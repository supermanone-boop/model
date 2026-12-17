// ==UserScript==
// @name         GeoFS Universal Aircraft & Livery Spawner
// @namespace    https://chatgpt.com/geofs-tools
// @version      2.2.0
// @description  Auto-detect GeoFS aircraft GLTF/GLB models, apply LiverySelector textures, and adjust independent models.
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
    const SCAN_CONCURRENCY = 12;

    const state = {
        viewer: null,
        catalog: [],
        descriptorCache: new Map(),
        modelDocumentCache: new Map(),
        textureCache: new Map(),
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

        const response = await fetch(requestURL, { credentials: 'same-origin', cache: 'default' });
        if (!response.ok) throw new Error(`aircraft descriptor HTTP ${response.status} (aircraft id: ${entry.id})`);
        const rawText = await response.text();
        if (!rawText || !rawText.trim()) {
            throw new Error(`aircraft descriptor response is empty (HTTP ${response.status}, aircraft id: ${entry.id})`);
        }
        const descriptor = parseAircraftRecord(rawText, entry);
        state.descriptorCache.set(entry.id, descriptor);
        return descriptor;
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
        select.add(new Option(liveries.length ? `塗装を選択 (${liveries.length})` : 'この機体に登録された塗装はありません', ''));
        liveries.forEach((livery, index) => {
            const prefix = livery.source === 'airline' ? `[${livery.airline}] ` : '';
            select.add(new Option(prefix + livery.name, String(index)));
        });

        if (!window.LiverySelector) {
            setStatus('Livery Selectorが見つかりません。起動後に「塗装一覧を更新」を押してください。');
        } else if (!liveries.length) {
            setStatus('Livery Selectorには接続済みですが、この機体の登録塗装はありません。');
        } else {
            setStatus(`LiverySelector接続済み：${liveries.length}件の塗装を読み込みました。`);
        }
    }

    function glbToGltf(buffer) {
        const view = new DataView(buffer);
        if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546C67) {
            throw new Error('GLBヘッダーが不正です');
        }
        const version = view.getUint32(4, true);
        if (version !== 2) throw new Error(`GLB ${version}.0 は未対応です（GLB 2.0が必要です）`);
        const declaredLength = view.getUint32(8, true);
        if (declaredLength > view.byteLength || declaredLength < 20) {
            throw new Error('GLBの宣言サイズが不正です');
        }

        let offset = 12;
        let gltf = null;
        let binChunk = null;
        while (offset + 8 <= declaredLength) {
            const chunkLength = view.getUint32(offset, true);
            const chunkType = view.getUint32(offset + 4, true);
            const chunkStart = offset + 8;
            const chunkEnd = chunkStart + chunkLength;
            if (chunkEnd > declaredLength) throw new Error('GLBチャンクがファイル範囲を超えています');

            if (chunkType === 0x4E4F534A) {
                const jsonBytes = new Uint8Array(buffer, chunkStart, chunkLength);
                const jsonText = new TextDecoder().decode(jsonBytes).replace(/[\u0000\u0020]+$/g, '');
                gltf = JSON.parse(jsonText);
            } else if (chunkType === 0x004E4942 && !binChunk) {
                binChunk = new Uint8Array(buffer.slice(chunkStart, chunkEnd));
            }
            // GLB仕様上、未知のチャンクは無視します。
            offset = chunkEnd;
        }

        if (!gltf || typeof gltf !== 'object') throw new Error('GLB内にJSONチャンクがありません');
        if (binChunk) {
            if (!Array.isArray(gltf.buffers) || !gltf.buffers.length) {
                throw new Error('GLBのBINチャンクに対応するbuffers[0]がありません');
            }
            const bufferIndex = gltf.buffers.findIndex(item => item && !item.uri);
            if (bufferIndex < 0) throw new Error('GLB内にURI未指定のバッファがありません');
            const declaredBufferBytes = Number(gltf.buffers[bufferIndex].byteLength || binChunk.byteLength);
            if (declaredBufferBytes > binChunk.byteLength) {
                throw new Error('GLBのBINチャンクがbuffers.byteLengthより短いです');
            }
            // BINチャンク末尾の4byte paddingはデータURIに含めず、元のbyteLengthと一致させます。
            const exactBinBytes = binChunk.subarray(0, declaredBufferBytes);
            gltf.buffers[bufferIndex] = {
                ...gltf.buffers[bufferIndex],
                uri: `data:application/octet-stream;base64,${base64FromBytes(exactBinBytes)}`,
                byteLength: declaredBufferBytes
            };
        }
        return gltf;
    }

    async function loadModelDocument(url) {
        if (state.modelDocumentCache.has(url)) return state.modelDocumentCache.get(url);
        const task = (async () => {
        const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'default' });
        if (!response.ok) throw new Error(`モデル取得失敗：HTTP ${response.status}`);
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength < 4) throw new Error('モデルファイルが空、または短すぎます');

        const bytes = new Uint8Array(buffer, 0, 4);
        const isGLB = bytes[0] === 0x67 && bytes[1] === 0x6C && bytes[2] === 0x54 && bytes[3] === 0x46;
        const urlIsGLB = new URL(url).pathname.toLowerCase().endsWith('.glb');
        if (urlIsGLB && !isGLB) throw new Error('URLは.glbですが、GLBバイナリのマジック値がありません');
        let gltf;
        if (isGLB) {
            gltf = glbToGltf(buffer);
        } else {
            const text = new TextDecoder().decode(buffer).replace(/^\uFEFF/, '').trim();
            if (!text) throw new Error('glTF JSONが空です');
            try { gltf = JSON.parse(text); }
            catch (e) { throw new Error(`glTF JSON解析失敗：${e.message}`); }
        }
        if (!gltf || typeof gltf !== 'object') throw new Error('モデル定義が不正です');
        const basePath = new URL('.', url).href;
        return { gltf, basePath, sourceUrl: url, format: isGLB ? 'GLB 2.0' : `glTF ${gltf.asset?.version || gltf.version || '1.x'}` };
        })();
        state.modelDocumentCache.set(url, task);
        // Keep memory use bounded while retaining recently used aircraft.
        if (state.modelDocumentCache.size > 8) {
            const oldest = state.modelDocumentCache.keys().next().value;
            if (oldest !== url) state.modelDocumentCache.delete(oldest);
        }
        try { return await task; }
        catch (e) { state.modelDocumentCache.delete(url); throw e; }
    }

    function deepClone(value) {
        try {
            if (typeof structuredClone === 'function') return structuredClone(value);
        } catch (_) {}
        return JSON.parse(JSON.stringify(value));
    }

    function blobToDataURI(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('画像データの読み込みに失敗しました'));
            reader.readAsDataURL(blob);
        });
    }

    async function imageURLToPNGDataURI(url) {
        const normalized = safeURL(url, LS_REPO + '/');
        if (!normalized) throw new Error('塗装画像URLが正しくありません');
        if (state.textureCache.has(normalized)) return state.textureCache.get(normalized);
        const task = (async () => {
        const response = await fetch(normalized, { mode: 'cors', credentials: 'omit', cache: 'default' });
        if (!response.ok) throw new Error(`塗装画像HTTP ${response.status}: ${normalized}`);
        const blob = await response.blob();
        // PNG/JPEG are already supported by Cesium: embed them directly and skip canvas work.
        if (/^image\/(png|jpeg)$/i.test(blob.type)) return await blobToDataURI(blob);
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
            return await blobToDataURI(png);
        } finally {
            if (bitmap && typeof bitmap.close === 'function') bitmap.close();
            if (objectURL) URL.revokeObjectURL(objectURL);
        }
        })();
        state.textureCache.set(normalized, task);
        if (state.textureCache.size > 16) {
            const oldest = state.textureCache.keys().next().value;
            if (oldest !== normalized) state.textureCache.delete(oldest);
        }
        try { return await task; }
        catch (e) { state.textureCache.delete(normalized); throw e; }
    }

    function removeUnsupportedImageExtensions(texture) {
        if (!texture.extensions) return;
        const extensions = { ...texture.extensions };
        delete extensions.KHR_texture_basisu;
        delete extensions.EXT_texture_webp;
        if (Object.keys(extensions).length) texture.extensions = extensions;
        else delete texture.extensions;
    }

    function dataURIMimeType(dataURI) {
        return /^data:([^;,]+)/i.exec(String(dataURI || ''))?.[1] || 'image/png';
    }

    function replaceGLTF2Texture(gltf, textureIndex, imageDataURI, name) {
        if (!Array.isArray(gltf.textures) || !Number.isInteger(textureIndex) || !gltf.textures[textureIndex]) return false;
        gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
        const imageIndex = gltf.images.length;
        gltf.images.push({ name, uri: imageDataURI, mimeType: dataURIMimeType(imageDataURI) });
        const replacement = { ...gltf.textures[textureIndex], source: imageIndex };
        removeUnsupportedImageExtensions(replacement);
        gltf.textures[textureIndex] = replacement;
        return true;
    }

    function applyGLTF2ToAllBaseColor(gltf, imageDataURI, name) {
        gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
        gltf.textures = Array.isArray(gltf.textures) ? gltf.textures : [];
        const imageIndex = gltf.images.length;
        gltf.images.push({ name, uri: imageDataURI, mimeType: dataURIMimeType(imageDataURI) });
        const textureMap = new Map();
        let changed = 0;

        function replaceTexture(info) {
            if (!info || !Number.isInteger(info.index)) return;
            const oldIndex = info.index;
            const oldTexture = gltf.textures[oldIndex];
            if (!oldTexture) return;

            let newIndex = textureMap.get(oldIndex);
            if (newIndex === undefined) {
                const replacement = { ...oldTexture, source: imageIndex };
                removeUnsupportedImageExtensions(replacement);
                newIndex = gltf.textures.length;
                gltf.textures.push(replacement); // sampler / texCoord / other supported properties are preserved
                textureMap.set(oldIndex, newIndex);
            }
            info.index = newIndex;
            changed++;
        }

        for (const material of gltf.materials || []) {
            replaceTexture(material.pbrMetallicRoughness?.baseColorTexture);
            replaceTexture(material.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture);
        }
        return changed;
    }

    function uniqueID(object, base) {
        let id = base;
        let n = 1;
        while (Object.prototype.hasOwnProperty.call(object, id)) id = `${base}_${n++}`;
        return id;
    }

    function applyGLTF1ToAllDiffuse(gltf, imageDataURI, name) {
        gltf.images = gltf.images && !Array.isArray(gltf.images) ? gltf.images : {};
        gltf.textures = gltf.textures && !Array.isArray(gltf.textures) ? gltf.textures : {};
        gltf.materials = gltf.materials && !Array.isArray(gltf.materials) ? gltf.materials : {};
        const imageID = uniqueID(gltf.images, 'gfas_livery_image');
        gltf.images[imageID] = { uri: imageDataURI, mimeType: dataURIMimeType(imageDataURI), name };
        const textureMap = new Map();
        let changed = 0;

        function replaceLegacyTexture(value) {
            const oldID = typeof value === 'string'
                ? value
                : (value && typeof value.index === 'string' ? value.index : null);
            if (!oldID || !gltf.textures[oldID]) return value;
            let newID = textureMap.get(oldID);
            if (!newID) {
                newID = uniqueID(gltf.textures, 'gfas_livery_texture');
                gltf.textures[newID] = { ...gltf.textures[oldID], source: imageID };
                textureMap.set(oldID, newID);
            }
            changed++;
            return typeof value === 'string' ? newID : { ...value, index: newID };
        }

        for (const material of Object.values(gltf.materials)) {
            if (material.values?.diffuse !== undefined) {
                material.values.diffuse = replaceLegacyTexture(material.values.diffuse);
            }
            const common = material.extensions?.KHR_materials_common;
            if (common?.values?.diffuse !== undefined) {
                common.values.diffuse = replaceLegacyTexture(common.values.diffuse);
            }
        }
        return changed;
    }

    function makeTexturedGltfFromDataURI(baseGltf, dataURI) {
        const gltf = deepClone(baseGltf);
        if (!dataURI) return { gltf, applied: 0 };
        const isV2 = Number.parseInt(gltf.asset?.version || gltf.version || '1', 10) >= 2;
        const applied = isV2
            ? applyGLTF2ToAllBaseColor(gltf, dataURI, 'GeoFS livery')
            : applyGLTF1ToAllDiffuse(gltf, dataURI, 'GeoFS livery');

        if (!applied) {
            throw new Error(`このモデルに差し替え可能なDiffuse / Base Colorテクスチャがありません（glTF ${isV2 ? '2.0' : '1.x'}）。`);
        }
        return { gltf, applied };
    }

    async function makeTexturedGltf(baseGltf, textureURL) {
        const dataURI = textureURL ? await imageURLToPNGDataURI(textureURL) : null;
        return makeTexturedGltfFromDataURI(baseGltf, dataURI);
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

    function getPrimaryLiveryTexture(livery) {
        const textures = Array.isArray(livery?.texture) ? livery.texture : [];
        const labels = livery?.meta?.labels || {};
        const entries = Array.isArray(labels)
            ? labels.map((name, index) => [String(name), [index]])
            : Object.entries(labels);
        const good = /texture|diffuse|albedo|base\s*color|color\s*map/i;
        const bad = /specular|normal|rough|metal|bump|opacity|alpha|emissive/i;
        for (let i = 0; i < entries.length; i++) {
            const [label, slots] = entries[i];
            if (!good.test(label) || bad.test(label)) continue;
            const groupIndex = i;
            const value = textures[groupIndex];
            if (typeof value === 'string' && value.trim()) return value.trim();
            if (Array.isArray(slots)) {
                for (const slot of slots) {
                    const textureIndex = Number(slot);
                    const item = textures[textureIndex];
                    if (typeof item === 'string' && item.trim()) return item.trim();
                }
            }
        }
        // If no named albedo slot exists, avoid known non-colour maps when possible.
        for (let i = 0; i < textures.length; i++) {
            const value = textures[i];
            const label = entries[i]?.[0] || '';
            if (typeof value === 'string' && value.trim() && !bad.test(label)) return value.trim();
        }
        return '';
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

    function writePoseInputs(pose) {
        $('gfas-lat').value = Number(pose.lat).toFixed(6);
        $('gfas-lon').value = Number(pose.lon).toFixed(6);
        $('gfas-alt').value = Number(pose.alt).toFixed(1);
        $('gfas-heading').value = Number(pose.heading).toFixed(1);
    }

    function readSliderOffsets() {
        const get = (id, fallback) => {
            const value = Number($(id)?.value);
            return Number.isFinite(value) ? value : fallback;
        };
        return {
            distance: get('gfas-distance', 100),
            bearing: get('gfas-bearing', 0),
            altitude: get('gfas-alt-offset', 0),
            yaw: get('gfas-yaw', 0),
            pitch: get('gfas-pitch', 0),
            roll: get('gfas-roll', 0),
            scale: get('gfas-scale', 1)
        };
    }

    function applyPoseOffsets(basePose, offsets) {
        const C = window.Cesium;
        const basePosition = C.Cartesian3.fromDegrees(basePose.lon, basePose.lat, basePose.alt);
        const enu = C.Transforms.eastNorthUpToFixedFrame(basePosition);
        const bearing = C.Math.toRadians(Number(basePose.heading || 0) + Number(offsets.bearing || 0));
        const localOffset = new C.Cartesian3(
            Math.sin(bearing) * Number(offsets.distance || 0),
            Math.cos(bearing) * Number(offsets.distance || 0),
            Number(offsets.altitude || 0)
        );
        const worldPosition = C.Matrix4.multiplyByPoint(enu, localOffset, new C.Cartesian3());
        const cartographic = C.Cartographic.fromCartesian(worldPosition);
        return {
            lat: C.Math.toDegrees(cartographic.latitude),
            lon: C.Math.toDegrees(cartographic.longitude),
            alt: cartographic.height,
            heading: Number(basePose.heading || 0) + Number(offsets.yaw || 0),
            pitch: C.Math.toRadians(Number(offsets.pitch || 0)),
            roll: C.Math.toRadians(Number(offsets.roll || 0))
        };
    }

    function updateSliderReadouts() {
        const pairs = [
            ['gfas-distance', 'm'], ['gfas-bearing', '°'], ['gfas-alt-offset', 'm'],
            ['gfas-yaw', '°'], ['gfas-pitch', '°'], ['gfas-roll', '°'], ['gfas-scale', '×']
        ];
        for (const [id, unit] of pairs) {
            const value = $(id);
            const output = $(`${id}-value`);
            if (value && output) output.textContent = `${value.value}${unit}`;
        }
    }

    function loadPoseControls(instance) {
        if (!instance) return;
        writePoseInputs(instance.basePose || instance.pose);
        const offsets = instance.offsets || {};
        const values = {
            'gfas-distance': offsets.distance ?? 100,
            'gfas-bearing': offsets.bearing ?? 0,
            'gfas-alt-offset': offsets.altitude ?? 0,
            'gfas-yaw': offsets.yaw ?? 0,
            'gfas-pitch': offsets.pitch ?? 0,
            'gfas-roll': offsets.roll ?? 0,
            'gfas-scale': instance.scale ?? 1
        };
        for (const [id, value] of Object.entries(values)) if ($(id)) $(id).value = value;
        updateSliderReadouts();
    }

    function applySliderChanges() {
        updateSliderReadouts();
        const instance = selectedPlaced();
        if (!instance) return;
        instance.offsets = readSliderOffsets();
        instance.pose = applyPoseOffsets(instance.basePose || readPoseInputs(), instance.offsets);
        instance.scale = instance.offsets.scale;
        instance.model.modelMatrix = makeModelMatrix(instance.pose);
        instance.model.scale = instance.scale;
        setStatus(`配置を更新：距離 ${instance.offsets.distance} m / 回転 ${instance.offsets.yaw}° / Scale ${instance.scale}×`);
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
            incrementallyLoadTextures: true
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

    async function placeModel(sourceUrl, customName = '', sourceInfo = null, selectedLivery = null) {
        const url = safeURL(sourceUrl, location.href);
        if (!url || !/\.(gltf|glb)(?:[?#].*)?$/i.test(url)) {
            throw new Error('機体カタログから機体を選択してください');
        }
        const basePose = readPoseInputs();
        const offsets = readSliderOffsets();
        if (!Number.isFinite(offsets.scale) || offsets.scale <= 0) throw new Error('Scaleは0より大きい数値にしてください');
        const pose = applyPoseOffsets(basePose, offsets);
        const scale = offsets.scale;

        let textureURL = '';
        if (selectedLivery) {
            const primary = getPrimaryLiveryTexture(selectedLivery);
            if (primary) textureURL = safeURL(primary, LS_REPO + '/') || '';
            if (!textureURL) throw new Error('選択した塗装に適用可能なカラー用テクスチャがありません');
        }

        setStatus(textureURL ? '機体と塗装を並行読み込み中…' : '機体モデルを読み込み中…');
        // Start model and texture requests together. Both loaders deduplicate in-flight requests.
        const [documentData, textureDataURI] = await Promise.all([
            loadModelDocument(url),
            textureURL ? imageURLToPNGDataURI(textureURL) : Promise.resolve(null)
        ]);
        const textured = makeTexturedGltfFromDataURI(documentData.gltf, textureDataURI);

        const instance = {
            id: `gfas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: customName || sourceInfo?.aircraftName || sourceInfo?.name || url.split('/').pop(),
            sourceUrl: url,
            baseGltf: documentData.gltf,
            basePath: documentData.basePath,
            sourceInfo: sourceInfo || null,
            basePose: { ...basePose },
            offsets: { ...offsets },
            pose,
            scale,
            follow: false,
            model: null,
            livery: textureURL ? selectedLivery.name : null
        };
        const model = createCesiumModel(textured.gltf, instance.basePath, pose, scale);
        instance.model = model;
        try {
            await waitModelReady(model);
            if (selectedLivery && textureURL) applyLiveryMaterialOverrides(model, selectedLivery, sourceInfo || {});
        } catch (e) {
            state.viewer.scene.primitives.remove(model);
            throw e;
        }
        state.placed.push(instance);
        state.selectedId = instance.id;
        renderPlacedList();
        loadPoseControls(instance);
        updateLiverySelect(sourceInfo || null);
        setStatus(`配置しました：${instance.name}（${documentData.format} / テクスチャ ${textured.applied}箇所）`);
        log('placed', instance.name, url);
        return instance;
    }

    async function replaceSelectedWithLivery(livery) {
        const instance = selectedPlaced();
        if (!instance) throw new Error('先に追加済みモデルを選択してください');
        if (!livery) throw new Error('Livery Selectorの塗装を選択してください');

        const rawTextureURL = getPrimaryLiveryTexture(livery);
        const textureURL = rawTextureURL ? safeURL(rawTextureURL, LS_REPO + '/') : '';
        if (!textureURL) throw new Error('選択した塗装に適用可能なカラー用テクスチャがありません');

        setStatus('塗装を取得・適用しています…');
        const result = await makeTexturedGltf(instance.baseGltf, textureURL);
        const nextModel = createCesiumModel(result.gltf, instance.basePath, instance.pose, instance.scale);
        let materialChanges = 0;
        try {
            await waitModelReady(nextModel);
            materialChanges = applyLiveryMaterialOverrides(nextModel, livery, instance.sourceInfo || {});
        } catch (e) {
            state.viewer.scene.primitives.remove(nextModel);
            throw e;
        }
        const previous = instance.model;
        instance.model = nextModel;
        instance.livery = livery.name || 'LiverySelector';
        try { state.viewer.scene.primitives.remove(previous); } catch (_) {}
        setStatus(`塗装を適用しました：${instance.livery}（Diffuse/BaseColor ${result.applied}箇所・マテリアル ${materialChanges}箇所）`);
        log('texture replaced', { url: textureURL, slots: result.applied, model: instance.name });
    }

    function moveSelectedToPose(pose) {
        const instance = selectedPlaced();
        if (!instance) throw new Error('先に追加済みモデルを選択してください');
        instance.basePose = { ...pose };
        instance.offsets = instance.offsets || readSliderOffsets();
        instance.pose = applyPoseOffsets(instance.basePose, instance.offsets);
        instance.model.modelMatrix = makeModelMatrix(instance.pose);
        instance.follow = false;
        $('gfas-follow').checked = false;
        writePoseInputs(instance.basePose);
        setStatus(`選択モデルを自機位置へ移動しました：${instance.name}`);
    }

    function fillPoseFromOwnAircraft() {
        const pose = getOwnAircraftPose();
        writePoseInputs(pose);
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
                item.basePose = { ...pose };
                item.offsets = item.offsets || {};
                item.pose = applyPoseOffsets(item.basePose, item.offsets);
                item.model.modelMatrix = makeModelMatrix(item.pose);
            });
        };
        scene.preRender.addEventListener(state.frameHandler);
    }

    function fillAircraftSelect(filterText = '') {
        const select = $('gfas-aircraft-select');
        if (!select) return;
        if (!state.catalog.length) {
            state.catalog = getAircraftCatalog();
            state.catalog.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        }
        const previous = select.value || state.selectedSource?.aircraftId || '';
        const needle = String(filterText || '').trim().toLocaleLowerCase();
        const visible = needle
            ? state.catalog.filter(item => `${item.name} ${item.id}`.toLocaleLowerCase().includes(needle))
            : state.catalog;
        select.replaceChildren();
        select.add(new Option(`GeoFS機体一覧 (${visible.length}/${state.catalog.length})`, ''));
        visible.forEach(item => select.add(new Option(`${item.name} [${item.id}]`, item.id)));
        if (previous && visible.some(item => String(item.id) === String(previous))) select.value = previous;
        if (!state.selectedSource) setStatus(`GeoFS機体カタログ：${state.catalog.length}機体。機体を選択してください。`);
    }
    async function selectAircraftById(id) {
        const entry = state.catalog.find(item => item.id === String(id));
        if (!entry) throw new Error('選択した機体がカタログにありません');
        setStatus(`${entry.name} の aircraft.json を取得しています…`);
        const descriptor = await fetchAircraftDescriptor(entry);
        const candidates = collectModelCandidates(descriptor.definition, descriptor.basePath);
        if (!candidates.length) throw new Error(`${entry.name}：GLTF/GLBのモデルURLが定義から見つかりませんでした`);
        const root = candidates[0];
        const previousSourceId = state.selectedSource?.aircraftId || selectedPlaced()?.sourceInfo?.aircraftId || '';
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
        // One livery selector serves both placement and repainting. Clear an incompatible target
        // when the catalogue aircraft changes so a livery cannot be applied to the wrong type.
        if (previousSourceId && String(previousSourceId) !== String(entry.id) && selectedPlaced()) {
            state.selectedId = null;
            if ($('gfas-placed')) $('gfas-placed').value = '';
            if ($('gfas-follow')) $('gfas-follow').checked = false;
        }
        state.selectedSource = source;
        if ($('gfas-aircraft-select')) $('gfas-aircraft-select').value = entry.id;
        updateLiverySelect(source);
        const exportText = candidates.map(item => `${entry.name}\t${item.partName}\t${item.url}`).join('\n');
        const exportArea = $('gfas-url-export');
        if (exportArea) exportArea.value = exportText;
        setStatus(`${entry.name} を選択しました。モデルを先読みしています…`);
        // Prefetch the selected model while the user chooses a livery; placement reuses this promise.
        loadModelDocument(root.url).then(() => {
            if (state.selectedSource?.aircraftId === entry.id) setStatus(`${entry.name}：モデル読み込み準備完了。塗装を選んで追加できます。`);
        }).catch(e => warn('model prefetch failed; it will retry on placement:', e.message));
        log('aircraft assets', entry.name, candidates);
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
            #${PANEL_ID}{position:fixed;left:8px;bottom:8px;z-index:999999;background:rgba(13,18,25,.97);color:#eef3f8;border:1px solid #536170;border-radius:9px;width:min(330px,calc(100vw - 16px));max-height:70vh;overflow:hidden;font:12px/1.3 Arial,sans-serif;box-shadow:0 8px 30px #0009}
            #${PANEL_ID} *{box-sizing:border-box} #${PANEL_ID} button,#${PANEL_ID} input,#${PANEL_ID} select,#${PANEL_ID} textarea{font:inherit}
            #${PANEL_ID} button{background:#244c70;color:#fff;border:1px solid #547a9b;border-radius:5px;padding:5px 7px;cursor:pointer;min-height:28px}
            #${PANEL_ID} button:active{filter:brightness(1.25)} #${PANEL_ID} input:not([type=range]),#${PANEL_ID} select,#${PANEL_ID} textarea{width:100%;background:#1f2933;color:#fff;border:1px solid #566575;border-radius:4px;padding:5px;min-width:0}
            #${PANEL_ID} input[type=range]{width:100%;margin:2px 0 0;accent-color:#67b4f1}
            #${PANEL_ID} label{display:block;margin:5px 0 2px;color:#c8d3de;font-size:11px}
            #${PANEL_ID} .gfas-grid{display:grid;grid-template-columns:1fr 1fr;gap:5px}
            #${PANEL_ID} .gfas-row{display:flex;gap:5px;margin-top:5px} #${PANEL_ID} .gfas-row>*{flex:1;min-width:0}
            #${PANEL_ID} .gfas-body{padding:7px;overflow:auto;max-height:calc(70vh - 36px)}
            #${PANEL_ID} .gfas-head{display:flex;align-items:center;justify-content:space-between;background:#18232e;padding:7px 9px;border-bottom:1px solid #536170}
            #${PANEL_ID} .gfas-head strong{font-size:13px} #${PANEL_ID} .gfas-small{font-size:10px;color:#b8c4d0}
            #${PANEL_ID} textarea{height:58px;resize:vertical;font:10px/1.25 monospace}
            #${PANEL_ID} .gfas-section{border-top:1px solid #435261;margin-top:7px;padding-top:6px}
            #${PANEL_ID} .gfas-check{display:flex;align-items:center;gap:6px;margin-top:6px} #${PANEL_ID} .gfas-check input{width:auto}
            #${PANEL_ID} .gfas-slider{margin:3px 0 4px} #${PANEL_ID} .gfas-slider-head{display:flex;justify-content:space-between;gap:8px;color:#d8e4ef;font-size:10px}
            #${PANEL_ID} .gfas-slider-head output{font-variant-numeric:tabular-nums;color:#8fd0ff;white-space:nowrap}
            #${PANEL_ID} .gfas-slider-grid{display:grid;grid-template-columns:1fr 1fr;column-gap:9px;row-gap:0}
            #${PANEL_ID} details{border-top:1px solid #435261;margin-top:7px;padding-top:5px}
            #${PANEL_ID} details.gfas-pickers{border:1px solid #435261;border-radius:6px;margin:0 0 7px;padding:5px 7px}
            #${PANEL_ID} summary{cursor:pointer;color:#c8d3de;font-size:11px;padding:2px 0}
            #gfas-status{padding:6px;background:#101820;border-radius:4px;margin-top:6px;min-height:27px;overflow-wrap:anywhere;font-size:10px}
            @media(max-width:520px){#${PANEL_ID}{left:4px;bottom:4px;width:calc(100vw - 8px);max-height:68vh} #${PANEL_ID} .gfas-body{max-height:calc(68vh - 36px)}}
        `;
        document.head.appendChild(style);

        const panel = make('div', { id: PANEL_ID });
        const head = make('div', { className: 'gfas-head' });
        head.append(make('strong', {}, 'GeoFS Aircraft / Livery Spawner'));
        const collapse = make('button', { type: 'button', title: 'パネルを折りたたむ' }, '−');
        const body = make('div', { className: 'gfas-body' });
        collapse.addEventListener('click', () => {
            const hidden = body.style.display === 'none';
            body.style.display = hidden ? 'block' : 'none';
            collapse.textContent = hidden ? '−' : '+';
        });
        head.append(collapse);
        panel.append(head, body);

        body.append(make('div', { className: 'gfas-small' }, '全GeoFS機体カタログから選択。glTF / GLB自動判定・先読み対応。'));

        const pickers = make('details', { className: 'gfas-pickers', open: true });
        pickers.append(make('summary', {}, '機体・塗装を選択'));
        pickers.append(make('label', {}, '機体カタログ（全モデル）'));
        pickers.append(make('input', { id: 'gfas-aircraft-filter', type: 'search', placeholder: '機体名・IDで検索' }));
        pickers.append(make('select', { id: 'gfas-aircraft-select' }));
        pickers.append(make('label', {}, 'Livery Selector 塗装'));
        pickers.append(make('select', { id: 'gfas-livery-select' }));
        const liveryRow = make('div', { className: 'gfas-row' });
        liveryRow.append(make('button', { id: 'gfas-refresh-livery', type: 'button' }, '塗装一覧を更新'));
        pickers.append(liveryRow);
        body.append(pickers);

        const mainButtons = make('div', { className: 'gfas-row' });
        mainButtons.append(make('button', { id: 'gfas-place', type: 'button' }, '選択した機体を追加'), make('button', { id: 'gfas-apply-livery', type: 'button' }, '選択機に塗装'));
        body.append(mainButtons);

        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('div', { className: 'gfas-small' }, '距離・方向・回転・サイズはスライダーで即時反映します。'));
        function slider(id, label, min, max, step, value) {
            const wrap = make('div', { className: 'gfas-slider' });
            const row = make('div', { className: 'gfas-slider-head' });
            row.append(make('span', {}, label), make('output', { id: `${id}-value` }, String(value)));
            wrap.append(row, make('input', { id, type: 'range', min, max, step, value }));
            return wrap;
        }
        body.append(slider('gfas-distance', '距離', 0, 2000, 5, 100));
        const sliderGrid = make('div', { className: 'gfas-slider-grid' });
        sliderGrid.append(
            slider('gfas-bearing', '方向', -180, 180, 1, 0),
            slider('gfas-alt-offset', '高度', -200, 1000, 1, 0),
            slider('gfas-yaw', 'ヨー', -180, 180, 1, 0),
            slider('gfas-pitch', 'ピッチ', -90, 90, 1, 0),
            slider('gfas-roll', 'ロール', -180, 180, 1, 0),
            slider('gfas-scale', 'サイズ', 0.1, 5, 0.05, 1)
        );
        body.append(sliderGrid);

        body.append(make('div', { className: 'gfas-section' }));
        body.append(make('label', {}, '配置済みモデル'));
        body.append(make('select', { id: 'gfas-placed' }));
        const placedButtons = make('div', { className: 'gfas-row' });
        placedButtons.append(make('button', { id: 'gfas-remove', type: 'button' }, '選択機を削除'), make('button', { id: 'gfas-remove-all', type: 'button' }, 'すべて削除'));
        body.append(placedButtons);
        const follow = make('label', { className: 'gfas-check' });
        follow.append(make('input', { id: 'gfas-follow', type: 'checkbox' }), document.createTextNode('選択モデルを自機に追従'));
        body.append(follow);

        // Only nonessential catalogue diagnostics are tucked away. No custom URL inputs exist.
        const advanced = make('details');
        advanced.append(make('summary', {}, '詳細オプション（全機体モデルURL一覧・診断）'));
        const catalogButtons = make('div', { className: 'gfas-row' });
        catalogButtons.append(make('button', { id: 'gfas-scan-all', type: 'button' }, '全機体のモデルURLを収集'));
        advanced.append(catalogButtons);
        advanced.append(make('textarea', { id: 'gfas-url-export', readOnly: true, placeholder: 'ここに抽出されたモデルURLが表示されます。' }));
        body.append(advanced);

        const placement = make('details');
        placement.append(make('summary', {}, '配置詳細（座標・高度・方位）'));
        placement.append(make('label', {}, '基準位置'));
        const coords = make('div', { className: 'gfas-grid' });
        coords.append(
            make('input', { id: 'gfas-lat', type: 'number', step: 'any', placeholder: '緯度' }),
            make('input', { id: 'gfas-lon', type: 'number', step: 'any', placeholder: '経度' }),
            make('input', { id: 'gfas-alt', type: 'number', step: 'any', placeholder: '高度 m' }),
            make('input', { id: 'gfas-heading', type: 'number', step: 'any', placeholder: '基準方位 °' })
        );
        placement.append(coords);
        const poseButtons = make('div', { className: 'gfas-row' });
        poseButtons.append(
            make('button', { id: 'gfas-copy-own', type: 'button' }, '自機位置を取得'),
            make('button', { id: 'gfas-apply-coords', type: 'button' }, '座標を反映'),
            make('button', { id: 'gfas-move-own', type: 'button' }, '選択機を自機へ')
        );
        placement.append(poseButtons);
        body.append(placement);

        body.append(make('div', { id: 'gfas-status' }, 'GeoFSを確認しています…'));
        document.body.appendChild(panel);

        $('gfas-aircraft-filter').addEventListener('input', () => fillAircraftSelect($('gfas-aircraft-filter').value));
        $('gfas-refresh-livery').addEventListener('click', () => {
            try {
                if (!state.selectedSource) throw new Error('先に機体カタログから機体を選択してください');
                updateLiverySelect(state.selectedSource);
                setStatus('塗装一覧を更新しました。');
            } catch (e) { setStatus(e.message, true); }
        });
        $('gfas-aircraft-select').addEventListener('change', async event => {
            if (!event.target.value) return;
            try { await selectAircraftById(event.target.value); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-scan-all').addEventListener('click', async () => {
            try { await scanAllAircraft(); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-copy-own').addEventListener('click', () => {
            try { fillPoseFromOwnAircraft(); setStatus('自機の座標・方位を基準位置に設定しました。'); }
            catch (e) { setStatus(e.message, true); }
        });
        $('gfas-place').addEventListener('click', async () => {
            try {
                const sourceInfo = state.selectedSource;
                const url = sourceInfo?.modelUrl;
                if (!url) throw new Error('先に機体カタログから機体を選択してください');
                const liveryValue = $('gfas-livery-select').value;
                const selectedLivery = liveryValue === '' ? null : state.currentLiveries[Number(liveryValue)];
                await placeModel(url, '', sourceInfo, selectedLivery);
            } catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfas-placed').addEventListener('change', event => {
            state.selectedId = event.target.value || null;
            const instance = selectedPlaced();
            $('gfas-follow').checked = !!instance?.follow;
            if (instance) {
                loadPoseControls(instance);
                if (instance.sourceInfo) {
                    state.selectedSource = instance.sourceInfo;
                    $('gfas-aircraft-filter').value = '';
                    fillAircraftSelect('');
                    $('gfas-aircraft-select').value = String(instance.sourceInfo.aircraftId);
                }
            }
            updateLiverySelect(instance ? instance.sourceInfo : state.selectedSource);
        });
        $('gfas-apply-coords').addEventListener('click', () => {
            try {
                const instance = selectedPlaced();
                if (!instance) throw new Error('先に追加済みモデルを選択してください');
                instance.basePose = readPoseInputs();
                instance.offsets = readSliderOffsets();
                instance.pose = applyPoseOffsets(instance.basePose, instance.offsets);
                instance.scale = instance.offsets.scale;
                instance.model.modelMatrix = makeModelMatrix(instance.pose);
                instance.model.scale = instance.scale;
                setStatus('入力した基準座標を選択モデルに反映しました。');
            } catch (e) { setStatus(e.message, true); }
        });
        $('gfas-move-own').addEventListener('click', () => {
            try { moveSelectedToPose(getOwnAircraftPose()); loadPoseControls(selectedPlaced()); }
            catch (e) { setStatus(e.message, true); }
        });
        $('gfas-follow').addEventListener('change', event => {
            const instance = selectedPlaced();
            if (!instance) { event.target.checked = false; return setStatus('追従させるモデルを選択してください', true); }
            instance.follow = event.target.checked;
            setStatus(instance.follow ? `${instance.name} を自機に追従させます。` : `${instance.name} の追従を解除しました。`);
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
                await replaceSelectedWithLivery(livery);
            } catch (e) { error(e); setStatus(e.message, true); }
        });
        for (const id of ['gfas-distance', 'gfas-bearing', 'gfas-alt-offset', 'gfas-yaw', 'gfas-pitch', 'gfas-roll', 'gfas-scale']) {
            $(id).addEventListener('input', applySliderChanges);
        }
        updateSliderReadouts();
    }

    async function init() {
        try {
            await waitForGeoFS();
            state.viewer = geofs.api.viewer;
            addUI();
            fillAircraftSelect();
            refreshFollowHandler();
            renderPlacedList();
            try { fillPoseFromOwnAircraft(); } catch (_) {}
            updateLiverySelect(null);
            log('ready');
        } catch (e) {
            error(e);
        }
    }

    init();
})();
