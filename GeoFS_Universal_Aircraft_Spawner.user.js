// ==UserScript==
// @name         GeoFS Universal Aircraft & Livery Spawner
// @namespace    https://chatgpt.com/geofs-tools
// @version      1.0.1
// @description  Discover GeoFS aircraft model URLs, place independent GLTF/GLB aircraft, and apply LiverySelector liveries.
// @match        https://www.geo-fs.com/*
// @match        https://geo-fs.com/*
// @match        https://*.geo-fs.com/*
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    const PREFIX = '[GeoFS Aircraft Spawner]';
    const LS_REPO = 'https://cdn.jsdelivr.net/gh/kolos26/GEOFS-LiverySelector@main';
    const PANEL_ID = 'geofs-universal-aircraft-spawner';
    const READY_TIMEOUT_MS = 90000;
    const SCAN_CONCURRENCY = 3;

    const state = {
        viewer: null,
        catalog: [],
        descriptorCache: new Map(),
        placed: [],
        selectedId: null,
        selectedSource: null,
        currentLiveries: [],
        frameHandler: null,
        isScanning: false
    };

    const log = (...args) => console.log(PREFIX, ...args);
    const warn = (...args) => console.warn(PREFIX, ...args);
    const error = (...args) => console.error(PREFIX, ...args);

    function waitForGeoFS() {
        return new Promise((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
                const g = window.geofs;
                const ok = g && g.api && g.api.viewer && g.aircraft && g.aircraft.instance && window.Cesium;
                if (ok) {
                    clearInterval(timer);
                    resolve();
                } else if (Date.now() - started > READY_TIMEOUT_MS) {
                    clearInterval(timer);
                    reject(new Error('GeoFS initialization timeout'));
                }
            }, 400);
        });
    }

    const $ = (id) => document.getElementById(id);

    function make(tag, attrs = {}, text = '') {
        const el = document.createElement(tag);
        Object.entries(attrs).forEach(([key, value]) => {
            if (key === 'style') el.style.cssText = value;
            else if (key in el) el[key] = value;
            else el.setAttribute(key, value);
        });
        if (text !== '') el.textContent = text;
        return el;
    }

    function setStatus(message, isError = false) {
        const el = $('gfas-status');
        if (!el) return;
        el.textContent = message;
        el.style.color = isError ? '#ff8d8d' : '#b8e6c0';
    }

    function safeURL(url, base = location.href) {
        try {
            return new URL(String(url), base).href;
        } catch (_) {
            return null;
        }
    }

    function ensureSlash(value) {
        return String(value || '').endsWith('/') ? String(value) : String(value || '') + '/';
    }

    function utf8FromBase64(value) {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }

    function base64FromBytes(bytes) {
        let binary = '';
        const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) {
            binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
        }
        return btoa(binary);
    }

    function parseAircraftRecord(rawText, fallbackEntry) {
        const entryId = String(fallbackEntry?.id ?? 'unknown');
        const text = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
        if (!text) {
            throw new Error(`aircraft descriptor response is empty (aircraft id: ${entryId})`);
        }

        let record;
        try {
            record = JSON.parse(text);
        } catch (e) {
            const preview = text.slice(0, 90).replace(/\s+/g, ' ');
            const looksLikeHTML = /^<!doctype|^<html|^</i.test(text);
            throw new Error(
                `aircraft descriptor is not JSON (aircraft id: ${entryId}${looksLikeHTML ? ', HTML/error page received' : ''}; response starts: ${JSON.stringify(preview)})`
            );
        }

        if (!record || typeof record !== 'object' || Array.isArray(record) || record.error) {
            const reason = record?.error ? String(record.error) : 'empty or invalid descriptor';
            throw new Error(`GeoFS returned an invalid aircraft descriptor (aircraft id: ${entryId}; ${reason})`);
        }

        let definition = null;
        let definitionError = null;
        const rawDefinition = record.definition;

        if (typeof rawDefinition === 'string') {
            const value = rawDefinition.trim().replace(/^\uFEFF/, '');
            if (!value) {
                throw new Error(`aircraft descriptor contains an empty definition field (aircraft id: ${entryId})`);
            }

            // GeoFS descriptors normally store definition as Base64. Use GeoFS's
            // own parser first so its decoding rules stay in sync with the game.
            const nativeParser = window.geofs?.aircraft?.instance?.parseRecord;
            if (typeof nativeParser === 'function') {
                try {
                    const parsed = nativeParser.call(window.geofs.aircraft.instance, JSON.stringify(record));
                    if (parsed && Array.isArray(parsed.parts)) definition = parsed;
                } catch (e) {
                    definitionError = e;
                }
            }

            // Fallback for direct JSON definitions and environments without parseRecord.
            if (!definition) {
                if (value.startsWith('{') || value.startsWith('[')) {
                    try {
                        definition = JSON.parse(value);
                    } catch (e) {
                        definitionError = e;
                    }
                } else {
                    try {
                        const base64 = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
                        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 === 1) {
                            throw new Error('definition is not valid Base64');
                        }
                        const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
                        const decoded = utf8FromBase64(padded).replace(/^\uFEFF/, '').trim();
                        if (!decoded) throw new Error('decoded definition is empty');
                        definition = JSON.parse(decoded);
                    } catch (e) {
                        definitionError = e;
                    }
                }
            }
        } else if (rawDefinition && typeof rawDefinition === 'object' && !Array.isArray(rawDefinition)) {
            definition = rawDefinition;
        } else if (Array.isArray(record.parts)) {
            // Some community aircraft.json endpoints return the definition directly.
            definition = record;
        }

        if (!definition || !Array.isArray(definition.parts)) {
            const detail = definitionError?.message ? `; decode detail: ${definitionError.message}` : '';
            throw new Error(`aircraft definition does not contain a parts[] array (aircraft id: ${entryId}${detail})`);
        }

        const currentFullPath = window.geofs?.aircraft?.instance?.fullPath;
        const fullPath = record.fullPath || fallbackEntry?.path || currentFullPath || location.origin + '/';
        const basePath = safeURL(ensureSlash(fullPath), location.origin + '/') || (location.origin + '/');
        return { record, definition, basePath };
    }

    function getPartModelValue(part) {
        if (!part) return null;
        const gltf2 = part.gltf2model;
        if (gltf2 && typeof gltf2.url === 'string') return gltf2.url;
        const model = part.model;
        if (model && typeof model.url === 'string') return model.url;
        if (typeof model === 'string') return model;
        return null;
    }

    function collectModelCandidates(definition, basePath) {
        const parts = Array.isArray(definition.parts) ? definition.parts : [];
        const candidates = [];
        parts.forEach((part, partIndex) => {
            const raw = getPartModelValue(part);
            if (!raw) return;
            const resolved = safeURL(raw, raw.startsWith('/') ? location.origin + '/' : basePath);
            if (!resolved || !/\.(gltf|glb)(?:[?#].*)?$/i.test(resolved)) return;
            candidates.push({
                partIndex,
                partName: part.name || `part_${partIndex}`,
                node: part.node || '',
                isRoot: part.name === 'root' || part.node === 'root' || part.parent == null || part.parent === '',
                url: resolved
            });
        });
        candidates.sort((a, b) => Number(b.isRoot) - Number(a.isRoot));
        return candidates;
    }

    function getAircraftCatalog() {
        const list = window.geofs?.aircraftList;
        if (!list || typeof list !== 'object') return [];
        return Object.entries(list).map(([key, item]) => ({
            id: String(item?.id ?? key),
            key,
            name: String(item?.name || `Aircraft ${key}`),
            path: item?.path || '',
            local: !!item?.local,
            raw: item
        })).filter(item => item.id && item.name);
    }

    async function fetchAircraftDescriptor(entry) {
        if (state.descriptorCache.has(entry.id)) return state.descriptorCache.get(entry.id);

        const current = window.geofs?.aircraft?.instance;
        if (current && String(current.id) === String(entry.id) && current.definition?.parts?.length) {
            const fullPath = current.fullPath || entry.path || location.origin + '/';
            const basePath = safeURL(ensureSlash(fullPath), location.origin + '/') || location.origin + '/';
            const descriptor = {
                record: current.aircraftRecord || { id: entry.id, name: entry.name, fullPath },
                definition: current.definition,
                basePath
            };
            state.descriptorCache.set(entry.id, descriptor);
            return descriptor;
        }

        let requestURL;
        if (entry.local && entry.path) {
            const localAircraftPath = safeURL(ensureSlash(entry.path), location.origin + '/');
            requestURL = localAircraftPath ? safeURL('aircraft.json', localAircraftPath) : null;
        } else {
            const query = new URLSearchParams({ id: entry.id });
            if (window.geofs?.killCache !== undefined) query.set('kc', String(window.geofs.killCache));
            requestURL = safeURL(`/models/aircraft/load.php?${query.toString()}`, location.origin);
        }
        if (!requestURL) throw new Error('could not construct aircraft descriptor URL');

        const response = await fetch(requestURL, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error(`aircraft descriptor HTTP ${response.status} (aircraft id: ${entry.id})`);
        const rawText = await response.text();
        if (!rawText || !rawText.trim()) {
            throw new Error(`aircraft descriptor response is empty (HTTP ${response.status}, aircraft id: ${entry.id})`);
        }
        const descriptor = parseAircraftRecord(rawText, entry);
        state.descriptorCache.set(entry.id, descriptor);
        return descriptor;
    }

    function currentAircraftEntry() {
        const ac = window.geofs?.aircraft?.instance;
        if (!ac) return null;
        const id = String(ac.id ?? ac.aircraftRecord?.id ?? '');
        const found = getAircraftCatalog().find(item => item.id === id || item.key === id);
        return found || {
            id,
            key: id,
            name: ac.aircraftRecord?.name || `Current Aircraft (${id})`,
            path: ac.fullPath || '',
            local: false,
            raw: {}
        };
    }

    function readCurrentAircraftDefinition() {
        const ac = window.geofs?.aircraft?.instance;
        if (!ac?.definition?.parts?.length) throw new Error('current aircraft definition is unavailable');
        const fullPath = ac.fullPath || location.origin + '/';
        const basePath = safeURL(ensureSlash(fullPath), location.origin + '/') || location.origin + '/';
        return { record: ac.aircraftRecord || {}, definition: ac.definition, basePath };
    }

    function aircraftPathKey(source) {
        try {
            const url = new URL(source.modelUrl);
            const pieces = url.pathname.split('/').filter(Boolean);
            return pieces.length >= 2 ? pieces[pieces.length - 2] : '';
        } catch (_) {
            return '';
        }
    }

    function getLiveryDatabase() {
        return window.LiverySelector?.liveryobj?.aircrafts || null;
    }

    function matchLiveryAircraft(source) {
        const db = getLiveryDatabase();
        if (!db) return null;
        const pathKey = source.aircraftPathKey || aircraftPathKey(source);
        if (pathKey && db[pathKey]) return { key: pathKey, aircraft: db[pathKey] };
        const id = String(source.aircraftId ?? '');
        const match = Object.entries(db).find(([, ac]) => String(ac?.acid ?? '') === id);
        return match ? { key: match[0], aircraft: match[1] } : null;
    }

    function buildLiveryOptions(source) {
        const match = matchLiveryAircraft(source);
        if (!match) return [];
        const options = [];
        const baseAircraft = match.aircraft;
        (baseAircraft.liveries || []).forEach((livery, index) => {
            if (!livery || livery.disabled || !Array.isArray(livery.texture)) return;
            options.push({
                source: 'main',
                airline: 'LiverySelector',
                name: livery.name || `Livery ${index + 1}`,
                credits: livery.credits || '',
                texture: livery.texture,
                materials: livery.materials || null,
                index: baseAircraft.index || [],
                parts: baseAircraft.parts || [],
                labels: baseAircraft.labels || {},
                defshader: baseAircraft.defshader || [],
                meta: baseAircraft,
                raw: livery
            });
        });

        const airlineObjects = window.LiverySelector?.airlineobjs || [];
        airlineObjects.forEach(airline => {
            if (!airline?.aircrafts) return;
            let aircraftEntry = airline.aircrafts[match.key];
            if (!aircraftEntry) aircraftEntry = airline.aircrafts[String(source.aircraftId ?? '')];
            if (!aircraftEntry) return;
            (aircraftEntry.liveries || []).forEach((livery, index) => {
                if (!livery || !Array.isArray(livery.texture)) return;
                options.push({
                    source: 'airline',
                    airline: airline.name || 'Virtual Airline',
                    name: livery.name || `Livery ${index + 1}`,
                    credits: livery.credits || '',
                    texture: livery.texture,
                    materials: livery.materials || null,
                    index: baseAircraft.index || [],
                    parts: baseAircraft.parts || [],
                    labels: baseAircraft.labels || {},
                    defshader: baseAircraft.defshader || [],
                    meta: baseAircraft,
                    raw: livery
                });
            });
        });
        return options;
    }

    function updateLiverySelect(sourceOverride) {
        const select = $('gfas-livery-select');
        if (!select) return;
        select.replaceChildren();
        const activeInstance = selectedPlaced();
        const source = sourceOverride !== undefined
            ? sourceOverride
            : (activeInstance ? activeInstance.sourceInfo : state.selectedSource);
        if (!source) {
            select.add(new Option('先に機体を選択してください', ''));
            state.currentLiveries = [];
            return;
        }

        const liveries = buildLiveryOptions(source);
        state.currentLiveries = liveries;
        select.add(new Option(liveries.length ? `塗装を選択 (${liveries.length})` : '対応塗装なし / URL指定を使用', ''));
        liveries.forEach((livery, index) => {
            const prefix = livery.source === 'airline' ? `[${livery.airline}] ` : '';
            select.add(new Option(prefix + livery.name, String(index)));
        });

        if (!window.LiverySelector) {
            setStatus('LiverySelector未検出です。先にLivery Selectorを起動してください（塗装URLの直接指定は使用できます）。');
        } else if (!liveries.length) {
            setStatus('LiverySelectorには接続済みですが、この機体の登録塗装は見つかりません。独自テクスチャURLを指定できます。');
        } else {
            setStatus(`LiverySelector接続済み：${liveries.length}件の塗装を読み込みました。`);
        }
    }

    function glbToGltf(buffer) {
        const view = new DataView(buffer);
        if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546C67) {
            throw new Error('invalid GLB magic/header');
        }
        const version = view.getUint32(4, true);
        if (version !== 2) throw new Error(`GLB version ${version} is not supported (GLB 2.0 required)`);
        const declaredLength = view.getUint32(8, true);
        if (declaredLength > view.byteLength) throw new Error('GLB length exceeds downloaded data');

        let offset = 12;
        let gltf = null;
        let binChunk = null;
        while (offset + 8 <= declaredLength) {
            const chunkLength = view.getUint32(offset, true);
            const chunkType = view.getUint32(offset + 4, true);
            const start = offset + 8;
            const end = start + chunkLength;
            if (end > declaredLength) throw new Error('GLB chunk exceeds file length');
            if (chunkType === 0x4E4F534A) {
                const jsonBytes = new Uint8Array(buffer, start, chunkLength);
                const jsonText = new TextDecoder().decode(jsonBytes).replace(/[\u0000\u0020]+$/g, '');
                gltf = JSON.parse(jsonText);
            } else if (chunkType === 0x004E4942) {
                binChunk = new Uint8Array(buffer.slice(start, end));
            }
            offset = end;
        }
        if (!gltf) throw new Error('GLB JSON chunk not found');
        if (binChunk && Array.isArray(gltf.buffers) && gltf.buffers.length) {
            gltf.buffers[0].uri = `data:application/octet-stream;base64,${base64FromBytes(binChunk)}`;
            gltf.buffers[0].byteLength = binChunk.byteLength;
        }
        return gltf;
    }

    async function loadModelDocument(url) {
        const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!response.ok) throw new Error(`model download HTTP ${response.status}`);
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
        const isGLB = bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6C && bytes[2] === 0x54 && bytes[3] === 0x46;
        const gltf = isGLB || /\.glb(?:[?#].*)?$/i.test(url) ? glbToGltf(buffer) : JSON.parse(new TextDecoder().decode(buffer).replace(/^\uFEFF/, ''));
        const basePath = /\.glb(?:[?#].*)?$/i.test(url) ? new URL('.', url).href : new URL('.', url).href;
        return { gltf, basePath, sourceUrl: url };
    }

    function deepClone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    async function imageURLToPNGDataURI(url) {
        const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!response.ok) throw new Error(`texture HTTP ${response.status}: ${url}`);
        const blob = await response.blob();
        let bitmap = null;
        let objectURL = null;
        try {
            if (window.createImageBitmap) {
                bitmap = await createImageBitmap(blob);
            } else {
                objectURL = URL.createObjectURL(blob);
                const img = new Image();
                await new Promise((resolve, reject) => {
                    img.onload = resolve;
                    img.onerror = () => reject(new Error('texture decode failed'));
                    img.src = objectURL;
                });
                bitmap = img;
            }
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width || bitmap.naturalWidth;
            canvas.height = bitmap.height || bitmap.naturalHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('2D canvas context unavailable');
            ctx.drawImage(bitmap, 0, 0);
            const png = await new Promise((resolve, reject) => {
                canvas.toBlob(blobResult => blobResult ? resolve(blobResult) : reject(new Error('PNG encode failed')), 'image/png');
            });
            return await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('PNG data URL conversion failed'));
                reader.readAsDataURL(png);
            });
        } finally {
            if (bitmap && typeof bitmap.close === 'function') bitmap.close();
            if (objectURL) URL.revokeObjectURL(objectURL);
        }
    }

    function removeUnsupportedImageExtensions(texture) {
        if (!texture.extensions) return;
        const extensions = { ...texture.extensions };
        delete extensions.KHR_texture_basisu;
        delete extensions.EXT_texture_webp;
        if (Object.keys(extensions).length) texture.extensions = extensions;
        else delete texture.extensions;
    }

    function replaceGLTF2Texture(gltf, textureIndex, imageDataURI, name) {
        if (!Array.isArray(gltf.textures) || !Number.isInteger(textureIndex) || !gltf.textures[textureIndex]) return false;
        gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
        const imageIndex = gltf.images.length;
        gltf.images.push({ name, uri: imageDataURI, mimeType: 'image/png' });
        const replacement = { ...gltf.textures[textureIndex], source: imageIndex };
        removeUnsupportedImageExtensions(replacement);
        gltf.textures[textureIndex] = replacement;
        return true;
    }

    function applyGLTF2ToAllBaseColor(gltf, imageDataURI, name) {
        gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
        gltf.textures = Array.isArray(gltf.textures) ? gltf.textures : [];
        const imageIndex = gltf.images.length;
        gltf.images.push({ name, uri: imageDataURI, mimeType: 'image/png' });
        const textureIndex = gltf.textures.length;
        gltf.textures.push({ source: imageIndex });
        let changed = 0;
        (gltf.materials || []).forEach(material => {
            const info = material.pbrMetallicRoughness?.baseColorTexture;
            if (info) {
                info.index = textureIndex;
                changed++;
            }
            const diffuse = material.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
            if (diffuse) {
                diffuse.index = textureIndex;
                changed++;
            }
        });
        return changed;
    }

    function applyGLTF1ToAllDiffuse(gltf, imageDataURI, name) {
        gltf.images = gltf.images && !Array.isArray(gltf.images) ? gltf.images : {};
        gltf.textures = gltf.textures && !Array.isArray(gltf.textures) ? gltf.textures : {};
        gltf.materials = gltf.materials && !Array.isArray(gltf.materials) ? gltf.materials : {};
        const imageId = `gfas_image_${Date.now()}`;
        const textureId = `gfas_texture_${Date.now()}`;
        gltf.images[imageId] = { uri: imageDataURI, mimeType: 'image/png', name };
        gltf.textures[textureId] = { source: imageId };
        let changed = 0;
        Object.values(gltf.materials).forEach(material => {
            if (material.values?.diffuse !== undefined) {
                material.values.diffuse = textureId;
                changed++;
            }
        });
        return changed;
    }

    async function makeTexturedGltf(baseGltf, mappings, fallbackTextureURL) {
        const gltf = deepClone(baseGltf);
        const isV2 = Number.parseInt(gltf.asset?.version || '1', 10) >= 2;
        let applied = 0;

        if (isV2) {
            for (const mapping of mappings || []) {
                const index = Number(mapping.index);
                if (!Number.isInteger(index) || index < 0) continue;
                const dataURI = await imageURLToPNGDataURI(mapping.url);
                if (replaceGLTF2Texture(gltf, index, dataURI, mapping.name || 'GeoFS livery')) applied++;
            }
            if (!applied && (fallbackTextureURL || mappings?.length)) {
                const fallback = fallbackTextureURL || mappings[0].url;
                const dataURI = await imageURLToPNGDataURI(fallback);
                applied = applyGLTF2ToAllBaseColor(gltf, dataURI, 'GeoFS livery fallback');
            }
        } else {
            const textureKeys = Object.keys(gltf.textures || {});
            for (const mapping of mappings || []) {
                const index = Number(mapping.index);
                if (!Number.isInteger(index) || index < 0 || index >= textureKeys.length) continue;
                const imageId = `gfas_image_${Date.now()}_${applied}`;
                const dataURI = await imageURLToPNGDataURI(mapping.url);
                gltf.images = gltf.images && !Array.isArray(gltf.images) ? gltf.images : {};
                gltf.images[imageId] = { uri: dataURI, mimeType: 'image/png' };
                const oldKey = textureKeys[index];
                gltf.textures[oldKey] = { ...gltf.textures[oldKey], source: imageId };
                applied++;
            }
            if (!applied && (fallbackTextureURL || mappings?.length)) {
                const fallback = fallbackTextureURL || mappings[0].url;
                const dataURI = await imageURLToPNGDataURI(fallback);
                applied = applyGLTF1ToAllDiffuse(gltf, dataURI, 'GeoFS livery fallback');
            }
        }

        if (!applied && (mappings?.length || fallbackTextureURL)) {
            throw new Error('このモデル内に指定されたテクスチャスロットがありません。機体と塗装の対応を確認してください。');
        }
        return { gltf, applied };
    }

    function getRootPartIndex(source) {
        return Number.isInteger(source.rootPartIndex) ? source.rootPartIndex : null;
    }

    function expandLiveryTextureList(livery) {
        const meta = livery?.meta || {};
        const textures = Array.isArray(livery?.texture) ? livery.texture : [];
        // LiverySelector stores maps by label group. Its native generateTextureList()
        // expands those groups to the per-texture-slot array using labels + defshader.
        const expanded = Array.isArray(meta.defshader) ? meta.defshader.slice() : [];
        Object.values(meta.labels || {}).forEach((slots, groupIndex) => {
            if (!Array.isArray(slots)) return;
            for (const rawIndex of slots) {
                const index = Number(rawIndex);
                if (Number.isInteger(index) && index >= 0 && textures[groupIndex] !== undefined) {
                    expanded[index] = textures[groupIndex];
                }
            }
        });
        return expanded;
    }

    function liveryMappings(livery, source) {
        const textureList = expandLiveryTextureList(livery);
        const meta = livery?.meta || {};
        const indices = Array.isArray(meta.index) ? meta.index : [];
        const partIndices = Array.isArray(meta.parts) ? meta.parts : [];
        const rootIndex = getRootPartIndex(source);
        const mappings = [];

        for (let i = 0; i < textureList.length; i++) {
            if (rootIndex !== null && Number(partIndices[i]) !== rootIndex) continue;
            const raw = textureList[i];
            if (typeof raw !== 'string' || !raw.trim()) continue;
            const textureIndex = Number(indices[i]);
            if (!Number.isInteger(textureIndex) || textureIndex < 0) continue;
            const resolved = safeURL(raw, LS_REPO + '/');
            if (resolved) mappings.push({ index: textureIndex, url: resolved, name: livery.name });
        }
        return mappings;
    }

    function applyLiveryMaterialOverrides(model, livery, source) {
        if (!model || !livery) return 0;
        const textureList = expandLiveryTextureList(livery);
        const meta = livery.meta || {};
        const partIndices = Array.isArray(meta.parts) ? meta.parts : [];
        const rootIndex = getRootPartIndex(source);
        const materials = Array.isArray(livery.materials) ? livery.materials : [];
        let changed = 0;

        for (let i = 0; i < textureList.length; i++) {
            const item = textureList[i];
            if (!item || typeof item !== 'object' || item.material === undefined) continue;
            if (rootIndex !== null && Number(partIndices[i]) !== rootIndex) continue;
            const material = materials[Number(item.material)];
            if (!material || !material.name) continue;
            const keys = Object.keys(material).filter(key => key !== 'name');
            const property = keys[0];
            const values = material[property];
            if (!property || !Array.isArray(values)) continue;
            try {
                const rgba = values.length >= 4 ? values.slice(0, 4) : [...values.slice(0, 3), 1.0];
                const cesiumMaterial = model.getMaterial?.(material.name);
                if (!cesiumMaterial) continue;
                cesiumMaterial.setValue(property, new window.Cesium.Cartesian4(...rgba));
                changed++;
            } catch (e) {
                warn('LiverySelector material override failed:', material.name, property, e);
            }
        }
        return changed;
    }

    function hasLiveryMaterialOverrides(livery, source) {
        if (!livery || !Array.isArray(livery.materials) || !livery.materials.length) return false;
        const list = expandLiveryTextureList(livery);
        const meta = livery.meta || {};
        const parts = Array.isArray(meta.parts) ? meta.parts : [];
        const rootIndex = getRootPartIndex(source);
        return list.some((item, index) => item && typeof item === 'object' && item.material !== undefined &&
            (rootIndex === null || Number(parts[index]) === rootIndex));
    }

    function getOwnAircraftPose() {
        const aircraft = window.geofs?.aircraft?.instance;
        const lla = aircraft?.llaLocation;
        if (!Array.isArray(lla) || lla.length < 2 || !Number.isFinite(Number(lla[0])) || !Number.isFinite(Number(lla[1]))) {
            throw new Error('自機の座標を取得できません');
        }
        const htr = Array.isArray(aircraft.htr) ? aircraft.htr : [0, 0, 0];
        return {
            lat: Number(lla[0]),
            lon: Number(lla[1]),
            alt: Number(lla[2] || 0),
            heading: Number(htr[0] || 0),
            pitch: Number(htr[1] || 0),
            roll: Number(htr[2] || 0)
        };
    }

    function makeModelMatrix(pose) {
        const C = window.Cesium;
        const position = C.Cartesian3.fromDegrees(pose.lon, pose.lat, pose.alt);
        // GeoFS htr[0] is heading in degrees; pitch/roll are already radians.
        const hpr = new C.HeadingPitchRoll(
            C.Math.toRadians(Number(pose.heading || 0)),
            Number(pose.pitch || 0),
            Number(pose.roll || 0)
        );
        return C.Transforms.headingPitchRollToFixedFrame(position, hpr);
    }

    function readPoseInputs() {
        const pose = {
            lat: Number($('gfas-lat').value),
            lon: Number($('gfas-lon').value),
            alt: Number($('gfas-alt').value),
            heading: Number($('gfas-heading').value),
            pitch: 0,
            roll: 0
        };
        if (![pose.lat, pose.lon, pose.alt, pose.heading].every(Number.isFinite)) throw new Error('座標・高度・方位は数値で入力してください');
        if (pose.lat < -90 || pose.lat > 90) throw new Error('緯度は -90〜90 の範囲です');
        if (pose.lon < -180 || pose.lon > 180) throw new Error('経度は -180〜180 の範囲です');
        return pose;
    }

    function createCesiumModel(gltf, basePath, pose, scale) {
        const C = window.Cesium;
        const model = new C.Model({
            gltf,
            basePath,
            modelMatrix: makeModelMatrix(pose),
            scale: Number(scale) || 1,
            asynchronous: true,
            incrementallyLoadTextures: false
        });
        model.errorEvent?.addEventListener((m, err) => error('Cesium model error:', err));
        state.viewer.scene.primitives.add(model);
        return model;
    }

    async function waitModelReady(model) {
        if (model.readyPromise?.then) await model.readyPromise;
        else if (model.ready === false) {
            await new Promise((resolve, reject) => {
                const start = Date.now();
                const timer = setInterval(() => {
                    if (model.ready) { clearInterval(timer); resolve(); }
                    else if (Date.now() - start > 60000) { clearInterval(timer); reject(new Error('model ready timeout')); }
                }, 100);
            });
        }
    }

    function removePlaced(instance) {
        if (!instance) return;
        try { state.viewer.scene.primitives.remove(instance.model); } catch (e) { warn('model remove failed', e); }
        state.placed = state.placed.filter(item => item.id !== instance.id);
        if (state.selectedId === instance.id) state.selectedId = null;
        renderPlacedList();
    }

    function selectedPlaced() {
        return state.placed.find(item => item.id === state.selectedId) || null;
    }

    function renderPlacedList() {
        const select = $('gfas-placed');
        if (!select) return;
        const previous = state.selectedId;
        select.replaceChildren();
        select.add(new Option('追加済みモデルを選択', ''));
        state.placed.forEach((item, index) => {
            select.add(new Option(`${index + 1}. ${item.name}`, item.id));
        });
        if (previous && state.placed.some(item => item.id === previous)) select.value = previous;
        else if (state.placed.length) {
            state.selectedId = state.placed[state.placed.length - 1].id;
            select.value = state.selectedId;
        }
    }

    async function placeModel(sourceUrl, customName = '', sourceInfo = null) {
        const url = safeURL(sourceUrl, location.href);
        if (!url || !/\.(gltf|glb)(?:[?#].*)?$/i.test(url)) {
            throw new Error('モデルURLは .gltf または .glb で指定してください');
        }
        const pose = readPoseInputs();
        const scale = Number($('gfas-scale').value);
        if (!Number.isFinite(scale) || scale <= 0) throw new Error('Scaleは0より大きい数値にしてください');

        setStatus('モデルを取得しています…');
        const documentData = await loadModelDocument(url);
        const instance = {
            id: `gfas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: customName || sourceInfo?.name || url.split('/').pop(),
            sourceUrl: url,
            baseGltf: documentData.gltf,
            basePath: documentData.basePath,
            sourceInfo: sourceInfo || null,
            pose,
            scale,
            follow: false,
            model: null,
            livery: null
        };
        const model = createCesiumModel(instance.baseGltf, instance.basePath, pose, scale);
        instance.model = model;
        try {
            await waitModelReady(model);
        } catch (e) {
            state.viewer.scene.primitives.remove(model);
            throw e;
        }
        state.placed.push(instance);
        state.selectedId = instance.id;
        renderPlacedList();
        updateLiverySelect(sourceInfo || null);
        setStatus(`配置しました：${instance.name}`);
        log('placed', instance.name, url);
        return instance;
    }

    async function replaceSelectedWithLivery(livery, customTextureURL = '') {
        const instance = selectedPlaced();
        if (!instance) throw new Error('先に追加済みモデルを選択してください');

        let mappings = [];
        let fallbackURL = customTextureURL.trim() ? safeURL(customTextureURL.trim()) : '';
        if (livery) {
            mappings = liveryMappings(livery, instance.sourceInfo || {});
            const meta = livery.meta || {};
            const hasPartSlotMap = Array.isArray(meta.index) && meta.index.length && Array.isArray(meta.parts) && meta.parts.length;
            if (!mappings.length && !hasPartSlotMap && !hasLiveryMaterialOverrides(livery, instance.sourceInfo || {})) {
                const firstTexture = livery.texture?.find(value => typeof value === 'string' && value.trim());
                if (firstTexture) fallbackURL = safeURL(firstTexture, LS_REPO + '/');
            }
        }
        if (customTextureURL.trim()) {
            // A manually entered texture explicitly overrides the selected LiverySelector entry.
            mappings = [];
            fallbackURL = safeURL(customTextureURL.trim());
        }
        const useLiveryMaterials = !!livery && !customTextureURL.trim();
        const materialOnly = useLiveryMaterials && hasLiveryMaterialOverrides(livery, instance.sourceInfo || {});
        if (!mappings.length && !fallbackURL && !materialOnly) throw new Error('塗装またはテクスチャURLを選択してください');

        setStatus('塗装画像を取得・PNG変換しています…');
        const result = await makeTexturedGltf(instance.baseGltf, mappings, fallbackURL);
        const nextModel = createCesiumModel(result.gltf, instance.basePath, instance.pose, instance.scale);
        let materialChanges = 0;
        try {
            await waitModelReady(nextModel);
            if (useLiveryMaterials) materialChanges = applyLiveryMaterialOverrides(nextModel, livery, instance.sourceInfo || {});
        } catch (e) {
            state.viewer.scene.primitives.remove(nextModel);
            throw e;
        }
        const previous = instance.model;
        instance.model = nextModel;
        instance.livery = livery?.name || 'Custom texture';
        try { state.viewer.scene.primitives.remove(previous); } catch (_) {}
        setStatus(`塗装を適用しました：${instance.livery}（テクスチャ${result.applied}箇所・マテリアル${materialChanges}箇所）`);
    }

    function moveSelectedToPose(pose) {
        const instance = selectedPlaced();
        if (!instance) throw new Error('先に追加済みモデルを選択してください');
        instance.pose = { ...pose };
        instance.model.modelMatrix = makeModelMatrix(instance.pose);
        instance.follow = false;
        $('gfas-follow').checked = false;
        setStatus(`選択モデルを移動しました：${instance.name}`);
    }

    function fillPoseFromOwnAircraft() {
        const pose = getOwnAircraftPose();
        $('gfas-lat').value = pose.lat.toFixed(6);
        $('gfas-lon').value = pose.lon.toFixed(6);
        $('gfas-alt').value = pose.alt.toFixed(1);
        $('gfas-heading').value = pose.heading.toFixed(1);
        return pose;
    }

    function refreshFollowHandler() {
        const scene = state.viewer.scene;
        if (state.frameHandler) {
            scene.preRender.removeEventListener(state.frameHandler);
            state.frameHandler = null;
        }
        state.frameHandler = () => {
            const followed = state.placed.filter(item => item.follow);
            if (!followed.length) return;
            let pose;
            try { pose = getOwnAircraftPose(); } catch (_) { return; }
            followed.forEach(item => {
                item.pose = { ...pose };
                item.model.modelMatrix = makeModelMatrix(item.pose);
            });
        };
        scene.preRender.addEventListener(state.frameHandler);
    }

    function fillAircraftSelect() {
        const select = $('gfas-aircraft-select');
        if (!select) return;
        const catalog = getAircraftCatalog();
        state.catalog = catalog;
        select.replaceChildren();
        select.add(new Option('GeoFS機体カタログから選択', ''));
        catalog.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        catalog.forEach(item => select.add(new Option(`${item.name} [${item.id}]`, item.id)));
        const current = currentAircraftEntry();
        if (current) {
            const existing = catalog.find(item => item.id === current.id);
            if (existing) select.value = existing.id;
        }
        setStatus(`GeoFS機体カタログ：${catalog.length}機体を検出。選択してモデルURLを抽出できます。`);
    }

    async function selectAircraftById(id) {
        const entry = state.catalog.find(item => item.id === String(id));
        if (!entry) throw new Error('選択した機体がカタログにありません');
        setStatus(`${entry.name} の aircraft.json を取得しています…`);
        const descriptor = await fetchAircraftDescriptor(entry);
        const candidates = collectModelCandidates(descriptor.definition, descriptor.basePath);
        if (!candidates.length) throw new Error(`${entry.name}：GLTF/GLBのモデルURLが定義から見つかりませんでした`);
        const root = candidates[0];
        const source = {
            aircraftId: entry.id,
            aircraftName: entry.name,
            aircraftPathKey: new URL(root.url).pathname.split('/').filter(Boolean).slice(-2, -1)[0] || '',
            modelUrl: root.url,
            rootPartIndex: root.partIndex,
            partName: root.partName,
            basePath: descriptor.basePath,
            modelCandidates: candidates,
            descriptor
        };
        state.selectedSource = source;
        $('gfas-model-url').value = root.url;
        updateLiverySelect();
        const exportText = candidates.map(item => `${entry.name}\t${item.partName}\t${item.url}`).join('\n');
        const exportArea = $('gfas-url-export');
        if (exportArea) exportArea.value = exportText;
        setStatus(`${entry.name}：${candidates.length}個のGLTF/GLB URLを抽出。標準配置用にroot候補を選びました。`);
        log('aircraft assets', entry.name, candidates);
        return source;
    }

    async function useCurrentAircraft() {
        const entry = currentAircraftEntry();
        const descriptor = readCurrentAircraftDefinition();
        const candidates = collectModelCandidates(descriptor.definition, descriptor.basePath);
        if (!candidates.length) throw new Error('現在の機体定義からGLTF/GLB URLが見つかりません');
        const root = candidates[0];
        const source = {
            aircraftId: entry?.id || String(window.geofs.aircraft.instance.id),
            aircraftName: entry?.name || window.geofs.aircraft.instance.aircraftRecord?.name || 'Current Aircraft',
            aircraftPathKey: new URL(root.url).pathname.split('/').filter(Boolean).slice(-2, -1)[0] || '',
            modelUrl: root.url,
            rootPartIndex: root.partIndex,
            partName: root.partName,
            basePath: descriptor.basePath,
            modelCandidates: candidates,
            descriptor
        };
        state.selectedSource = source;
        $('gfas-model-url').value = root.url;
        updateLiverySelect();
        $('gfas-url-export').value = candidates.map(item => `${source.aircraftName}\t${item.partName}\t${item.url}`).join('\n');
        setStatus(`現在の機体から${candidates.length}個のモデルURLを抽出しました。`);
        return source;
    }

    async function scanAllAircraft() {
        if (state.isScanning) return;
        state.isScanning = true;
        const catalog = getAircraftCatalog();
        state.catalog = catalog;
        const found = [];
        let nextIndex = 0;
        let done = 0;
        const total = catalog.length;
        setStatus(`全機体URLを取得中… 0/${total}`);

        const worker = async () => {
            while (true) {
                const index = nextIndex++;
                if (index >= catalog.length) return;
                const entry = catalog[index];
                try {
                    const descriptor = await fetchAircraftDescriptor(entry);
                    const candidates = collectModelCandidates(descriptor.definition, descriptor.basePath);
                    candidates.forEach(candidate => found.push({
                        aircraftId: entry.id,
                        aircraftName: entry.name,
                        partName: candidate.partName,
                        partIndex: candidate.partIndex,
                        isRoot: candidate.isRoot,
                        url: candidate.url
                    }));
                } catch (e) {
                    warn('scan skipped', entry.name, e.message);
                }
                done++;
                if (done % 5 === 0 || done === total) setStatus(`全機体URLを取得中… ${done}/${total}（${found.length}個を発見）`);
            }
        };
        try {
            await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, catalog.length) }, worker));
            found.sort((a, b) => a.aircraftName.localeCompare(b.aircraftName) || a.partIndex - b.partIndex);
            $('gfas-url-export').value = found.map(item => `${item.aircraftName}\t${item.partName}\t${item.url}`).join('\n');
            const seen = new Map();
            found.forEach(item => {
                if (!seen.has(item.aircraftId)) seen.set(item.aircraftId, item);
            });
            setStatus(`完了：${catalog.length}機体を照会、${found.length}個のGLTF/GLB URLを取得（機体定義が公開されているもの）。`);
            log(`URL scan complete: ${found.length} model assets`, found);
        } finally {
            state.isScanning = false;
        }
    }

    function addUI() {
        if ($(PANEL_ID)) return;
        const style = make('style');
        style.textContent = `
            #${PANEL_ID}{position:fixed;left:12px;bottom:12px;z-index:999999;background:rgba(13,18,25,.96);color:#eef3f8;border:1px solid #536170;border-radius:9px;width:min(410px,calc(100vw - 24px));max-height:82vh;overflow:hidden;font:13px/1.4 Arial,sans-serif;box-shadow:0 8px 30px #0009}
            #${PANEL_ID} *{box-sizing:border-box} #${PANEL_ID} button,#${PANEL_ID} input,#${PANEL_ID} select,#${PANEL_ID} textarea{font:inherit}
            #${PANEL_ID} button{background:#244c70;color:#fff;border:1px solid #547a9b;border-radius:5px;padding:7px 9px;cursor:pointer}
            #${PANEL_ID} button:active{filter:brightness(1.25)} #${PANEL_ID} input,#${PANEL_ID} select,#${PANEL_ID} textarea{width:100%;background:#1f2933;color:#fff;border:1px solid #566575;border-radius:4px;padding:6px}
            #${PANEL_ID} label{display:block;margin:7px 0 3px;color:#c8d3de;font-size:12px} #${PANEL_ID} .gfas-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}
            #${PANEL_ID} .gfas-row{display:flex;gap:7px;margin-top:7px} #${PANEL_ID} .gfas-row>*{flex:1;min-width:0}
            #${PANEL_ID} .gfas-body{padding:10px;overflow:auto;max-height:calc(82vh - 42px)} #${PANEL_ID} .gfas-head{display:flex;align-items:center;justify-content:space-between;background:#18232e;padding:9px 11px;border-bottom:1px solid #536170}
            #${PANEL_ID} .gfas-head strong{font-size:14px} #${PANEL_ID} .gfas-small{font-size:11px;color:#b8c4d0} #${PANEL_ID} textarea{height:76px;resize:vertical;font:10px/1.35 monospace}
            #${PANEL_ID} .gfas-section{border-top:1px solid #435261;margin-top:9px;padding-top:8px} #${PANEL_ID} .gfas-check{display:flex;align-items:center;gap:6px;margin-top:8px}
            #${PANEL_ID} .gfas-check input{width:auto} #gfas-status{padding:7px;background:#101820;border-radius:4px;margin-top:8px;min-height:34px;overflow-wrap:anywhere}
            @media(max-width:520px){#${PANEL_ID}{left:6px;bottom:6px;width:calc(100vw - 12px);max-height:80vh}}
        `;
        document.head.appendChild(style);

        const panel = make('div', { id: PANEL_ID });
        const head = make('div', { className: 'gfas-head' });
        head.append(make('strong', {}, 'GeoFS Aircraft & Livery Spawner'));
        const collapse = make('button', { type: 'button' }, '−');
        const body = make('div', { className: 'gfas-body' });
        collapse.addEventListener('click', () => {
            const hidden = body.style.display === 'none';
            body.style.display = hidden ? 'block' : 'none';
            collapse.textContent = hidden ? '−' : '+';
        });
        head.append(collapse);
        panel.append(head, body);

        body.append(make('div', { className: 'gfas-small' }, 'GeoFS機体カタログからモデルURLを抽出し、別個の静止モデルとして配置します。'));
        body.append(make('label', {}, '機体カタログ'));
        const aircraftSelect = make('select', { id: 'gfas-aircraft-select' });
        body.append(aircraftSelect);
        const catalogButtons = make('div', { className: 'gfas-row' });
        catalogButtons.append(
            make('button', { id: 'gfas-use-current', type: 'button' }, '現在の機体を取得'),
            make('button', { id: 'gfas-scan-all', type: 'button' }, '全機体URLを収集')
        );
        body.append(catalogButtons);

        body.append(make('label', {}, 'GLTF / GLB モデルURL（直接入力も可）'));
        body.append(make('input', { id: 'gfas-model-url', type: 'url', placeholder: 'https://.../aircraft.gltf または .glb' }));
        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('label', {}, 'Livery Selector 塗装データ'));
        body.append(make('select', { id: 'gfas-livery-select' }));
        body.append(make('label', {}, '独自テクスチャURL（入力時はLiverySelector塗装より優先）'));
        body.append(make('input', { id: 'gfas-texture-url', type: 'url', placeholder: 'https://.../livery.webp または .png' }));
        const liveryButtons = make('div', { className: 'gfas-row' });
        liveryButtons.append(make('button', { id: 'gfas-refresh-livery', type: 'button' }, '塗装一覧を再読込'), make('button', { id: 'gfas-apply-livery', type: 'button' }, '選択モデルに適用'));
        body.append(liveryButtons);

        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('label', {}, '配置座標（緯度・経度・高度 m）'));
        const coords = make('div', { className: 'gfas-grid' });
        coords.append(
            make('input', { id: 'gfas-lat', type: 'number', step: 'any', placeholder: '緯度' }),
            make('input', { id: 'gfas-lon', type: 'number', step: 'any', placeholder: '経度' }),
            make('input', { id: 'gfas-alt', type: 'number', step: 'any', placeholder: '高度 (m)' }),
            make('input', { id: 'gfas-heading', type: 'number', step: 'any', placeholder: '方位 (度)' })
        );
        body.append(coords);
        body.append(make('label', {}, 'Scale'));
        body.append(make('input', { id: 'gfas-scale', type: 'number', min: '0.01', step: 'any', value: '1' }));
        const poseButtons = make('div', { className: 'gfas-row' });
        poseButtons.append(make('button', { id: 'gfas-copy-own', type: 'button' }, '自機座標を入力'), make('button', { id: 'gfas-place', type: 'button' }, 'ここに追加'));
        body.append(poseButtons);

        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('label', {}, '追加済みモデル'));
        body.append(make('select', { id: 'gfas-placed' }));
        const placedButtons = make('div', { className: 'gfas-row' });
        placedButtons.append(make('button', { id: 'gfas-move-own', type: 'button' }, '自機位置へ移動'), make('button', { id: 'gfas-remove', type: 'button' }, '選択モデル削除'));
        body.append(placedButtons);
        const follow = make('label', { className: 'gfas-check' });
        const followCheck = make('input', { id: 'gfas-follow', type: 'checkbox' });
        follow.append(followCheck, document.createTextNode('選択モデルを自機に追従させる'));
        body.append(follow);
        body.append(make('button', { id: 'gfas-remove-all', type: 'button', style: 'width:100%;margin-top:7px;background:#713333;border-color:#a15c5c' }, '追加モデルをすべて削除'));

        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('label', {}, '抽出したモデルURL一覧（機体名 / パーツ / URL）'));
        body.append(make('textarea', { id: 'gfas-url-export', readOnly: true, placeholder: '「全機体URLを収集」または機体を選択すると、ここにURLを表示します。' }));
        body.append(make('div', { id: 'gfas-status' }, 'GeoFSを確認しています…'));
        document.body.appendChild(panel);

        $('gfas-aircraft-select').addEventListener('change', async event => {
            if (!event.target.value) return;
            try { await selectAircraftById(event.target.value); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-use-current').addEventListener('click', async () => {
            try { await useCurrentAircraft(); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-scan-all').addEventListener('click', async () => {
            try { await scanAllAircraft(); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-refresh-livery').addEventListener('click', updateLiverySelect);
        $('gfas-copy-own').addEventListener('click', () => {
            try { fillPoseFromOwnAircraft(); setStatus('自機の緯度・経度・高度・方位を入力しました。'); }
            catch (e) { setStatus(e.message, true); }
        });
        $('gfas-place').addEventListener('click', async () => {
            try {
                const url = $('gfas-model-url').value.trim();
                const normalized = safeURL(url, location.href);
                const sourceInfo = state.selectedSource && normalized === state.selectedSource.modelUrl
                    ? state.selectedSource
                    : null;
                await placeModel(url, '', sourceInfo);
            } catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-placed').addEventListener('change', event => {
            state.selectedId = event.target.value || null;
            const instance = selectedPlaced();
            $('gfas-follow').checked = !!instance?.follow;
            updateLiverySelect(instance ? instance.sourceInfo : state.selectedSource);
        });
        $('gfas-move-own').addEventListener('click', () => {
            try { moveSelectedToPose(getOwnAircraftPose()); }
            catch (e) { setStatus(e.message, true); }
        });
        $('gfas-follow').addEventListener('change', event => {
            const instance = selectedPlaced();
            if (!instance) { event.target.checked = false; return setStatus('追従させるモデルを選択してください', true); }
            instance.follow = event.target.checked;
            if (instance.follow) setStatus(`${instance.name} を自機に追従させます。`);
            else setStatus(`${instance.name} の追従を解除しました。`);
        });
        $('gfas-remove').addEventListener('click', () => {
            const instance = selectedPlaced();
            if (!instance) return setStatus('削除するモデルを選択してください', true);
            removePlaced(instance);
            setStatus('選択モデルを削除しました。');
        });
        $('gfas-remove-all').addEventListener('click', () => {
            [...state.placed].forEach(removePlaced);
            state.placed = [];
            state.selectedId = null;
            renderPlacedList();
            setStatus('追加モデルをすべて削除しました。');
        });
        $('gfas-apply-livery').addEventListener('click', async () => {
            try {
                const value = $('gfas-livery-select').value;
                const livery = value === '' ? null : state.currentLiveries[Number(value)];
                await replaceSelectedWithLivery(livery, $('gfas-texture-url').value);
            } catch (e) { error(e); setStatus(e.message, true); }
        });
    }

    async function init() {
        try {
            await waitForGeoFS();
            state.viewer = geofs.api.viewer;
            addUI();
            fillAircraftSelect();
            refreshFollowHandler();
            try { fillPoseFromOwnAircraft(); } catch (_) {}
            updateLiverySelect();
            log('ready');
        } catch (e) {
            error(e);
        }
    }

    init();
})();
