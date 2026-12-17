// ==UserScript==
// @name         GeoFS Aircraft & Livery Model Exporter
// @namespace    https://chatgpt.com/geofs-tools
// @version      3.2.0
// @description  Select any GeoFS aircraft, apply a LiverySelector livery, and download a self-contained GLTF/GLB model.
// @match        https://www.geo-fs.com/*
// @match        https://geo-fs.com/*
// @match        https://*.geo-fs.com/*
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    const PREFIX = '[GeoFS Model Exporter]';
    const LS_REPO = 'https://cdn.jsdelivr.net/gh/kolos26/GEOFS-LiverySelector@main';
    const PANEL_ID = 'geofs-model-exporter';
    const READY_TIMEOUT_MS = 90000;

    const state = {
        catalog: [],
        descriptorCache: new Map(),
        modelDocumentCache: new Map(),
        resourceCache: new Map(),
        textureCache: new Map(),
        selectedSource: null,
        currentLiveries: [],
        modelTask: null,
        modelTaskUrl: '',
        exporting: false,
        downloadURL: null
    };

    const log = (...args) => console.log(PREFIX, ...args);
    const warn = (...args) => console.warn(PREFIX, ...args);
    const error = (...args) => console.error(PREFIX, ...args);
    const $ = id => document.getElementById(id);

    function make(tag, attrs = {}, text = '') {
        const el = document.createElement(tag);
        for (const [key, value] of Object.entries(attrs)) {
            if (key === 'style') el.style.cssText = value;
            else if (key in el) el[key] = value;
            else el.setAttribute(key, value);
        }
        if (text !== '') el.textContent = text;
        return el;
    }

    function setStatus(message, isError = false) {
        const el = $('gfe-status');
        if (!el) return;
        el.textContent = message;
        el.style.color = isError ? '#ff9999' : '#aee6bc';
    }

    function waitForGeoFS() {
        return new Promise((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
                const g = window.geofs;
                if (g && g.aircraftList && typeof g.aircraftList === 'object') {
                    clearInterval(timer);
                    resolve();
                } else if (Date.now() - started > READY_TIMEOUT_MS) {
                    clearInterval(timer);
                    reject(new Error('GeoFS機体カタログの初期化がタイムアウトしました'));
                }
            }, 250);
        });
    }

    function safeURL(url, base = location.href) {
        try { return new URL(String(url), base).href; }
        catch (_) { return null; }
    }

    function ensureSlash(value) {
        const text = String(value || '');
        return text.endsWith('/') ? text : `${text}/`;
    }

    function utf8FromBase64(value) {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }

    function bytesToBase64(bytes) {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
        }
        return btoa(binary);
    }

    function dataURIToBytes(uri) {
        const match = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(String(uri));
        if (!match) throw new Error('不正なData URIです');
        const payload = match[3] || '';
        if (match[2]) {
            const binary = atob(payload);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return { bytes, mimeType: match[1] || 'application/octet-stream' };
        }
        return {
            bytes: new TextEncoder().encode(decodeURIComponent(payload)),
            mimeType: match[1] || 'text/plain'
        };
    }

    function bytesToDataURI(bytes, mimeType) {
        return `data:${mimeType || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`;
    }

    function parseAircraftRecord(rawText, fallbackEntry) {
        const entryId = String(fallbackEntry?.id ?? 'unknown');
        const text = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
        if (!text) throw new Error(`機体定義が空です（ID: ${entryId}）`);

        let record;
        try { record = JSON.parse(text); }
        catch (e) {
            const preview = text.slice(0, 75).replace(/\s+/g, ' ');
            throw new Error(`機体定義がJSONではありません（ID: ${entryId} / ${JSON.stringify(preview)}）`);
        }
        if (!record || typeof record !== 'object' || Array.isArray(record) || record.error) {
            throw new Error(`GeoFSから不正な機体定義が返されました（ID: ${entryId}）`);
        }

        let definition = null;
        let decodeError = null;
        const raw = record.definition;
        if (typeof raw === 'string') {
            const value = raw.trim().replace(/^\uFEFF/, '');
            if (!value) throw new Error(`機体定義のdefinitionが空です（ID: ${entryId}）`);
            const parser = window.geofs?.aircraft?.instance?.parseRecord;
            if (typeof parser === 'function') {
                try {
                    const parsed = parser.call(window.geofs.aircraft.instance, JSON.stringify(record));
                    if (parsed && Array.isArray(parsed.parts)) definition = parsed;
                } catch (e) { decodeError = e; }
            }
            if (!definition) {
                try {
                    if (value.startsWith('{') || value.startsWith('[')) definition = JSON.parse(value);
                    else {
                        const normalized = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
                        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
                            throw new Error('definitionのBase64形式が不正です');
                        }
                        const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
                        definition = JSON.parse(utf8FromBase64(padded).replace(/^\uFEFF/, '').trim());
                    }
                } catch (e) { decodeError = e; }
            }
        } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            definition = raw;
        } else if (Array.isArray(record.parts)) {
            definition = record;
        }

        if (!definition || !Array.isArray(definition.parts)) {
            throw new Error(`機体定義にparts[]がありません（ID: ${entryId}${decodeError ? ` / ${decodeError.message}` : ''}）`);
        }

        const fullPath = record.fullPath || fallbackEntry?.path || window.geofs?.aircraft?.instance?.fullPath || `${location.origin}/`;
        const basePath = safeURL(ensureSlash(fullPath), `${location.origin}/`) || `${location.origin}/`;
        return { record, definition, basePath };
    }

    function getPartModelValue(part) {
        if (!part) return null;
        if (typeof part.gltf2model?.url === 'string') return part.gltf2model.url;
        if (typeof part.model?.url === 'string') return part.model.url;
        if (typeof part.model === 'string') return part.model;
        return null;
    }

    function collectModelCandidates(definition, basePath) {
        const candidates = [];
        (Array.isArray(definition?.parts) ? definition.parts : []).forEach((part, partIndex) => {
            const raw = getPartModelValue(part);
            if (!raw) return;
            const url = safeURL(raw, raw.startsWith('/') ? `${location.origin}/` : basePath);
            if (!url || !/\.(gltf|glb)(?:[?#].*)?$/i.test(url)) return;
            candidates.push({
                partIndex,
                partName: part.name || `part_${partIndex}`,
                isRoot: part.name === 'root' || part.node === 'root' || part.parent == null || part.parent === '',
                url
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
            local: !!item?.local
        })).filter(item => item.id && item.name);
    }

    async function fetchAircraftDescriptor(entry) {
        if (state.descriptorCache.has(entry.id)) return state.descriptorCache.get(entry.id);
        const current = window.geofs?.aircraft?.instance;
        if (current && String(current.id) === String(entry.id) && current.definition?.parts?.length) {
            const fullPath = current.fullPath || entry.path || `${location.origin}/`;
            const descriptor = {
                record: current.aircraftRecord || { id: entry.id, name: entry.name, fullPath },
                definition: current.definition,
                basePath: safeURL(ensureSlash(fullPath), `${location.origin}/`) || `${location.origin}/`
            };
            state.descriptorCache.set(entry.id, descriptor);
            return descriptor;
        }

        let requestURL;
        if (entry.local && entry.path) {
            const folder = safeURL(ensureSlash(entry.path), `${location.origin}/`);
            requestURL = folder ? safeURL('aircraft.json', folder) : null;
        } else {
            const query = new URLSearchParams({ id: entry.id });
            if (window.geofs?.killCache !== undefined) query.set('kc', String(window.geofs.killCache));
            requestURL = safeURL(`/models/aircraft/load.php?${query}`, location.origin);
        }
        if (!requestURL) throw new Error('機体定義URLを作成できません');
        const response = await fetch(requestURL, { credentials: 'same-origin', cache: 'default' });
        if (!response.ok) throw new Error(`機体定義の取得に失敗しました（HTTP ${response.status} / ${entry.name}）`);
        const rawText = await response.text();
        const descriptor = parseAircraftRecord(rawText, entry);
        state.descriptorCache.set(entry.id, descriptor);
        return descriptor;
    }

    function aircraftPathKey(source) {
        try {
            const parts = new URL(source.modelUrl).pathname.split('/').filter(Boolean);
            return parts.length >= 2 ? parts[parts.length - 2] : '';
        } catch (_) { return ''; }
    }

    function getLiveryDatabase() {
        return window.LiverySelector?.liveryobj?.aircrafts || null;
    }

    function matchLiveryAircraft(source) {
        const db = getLiveryDatabase();
        if (!db) return null;
        const key = source.aircraftPathKey || aircraftPathKey(source);
        if (key && db[key]) return { key, aircraft: db[key] };
        const id = String(source.aircraftId ?? '');
        const match = Object.entries(db).find(([, aircraft]) => String(aircraft?.acid ?? '') === id);
        return match ? { key: match[0], aircraft: match[1] } : null;
    }

    function buildLiveryOptions(source) {
        const match = matchLiveryAircraft(source);
        if (!match) return [];
        const options = [];
        const base = match.aircraft;
        (base.liveries || []).forEach((livery, index) => {
            if (!livery || livery.disabled || !Array.isArray(livery.texture)) return;
            options.push({
                source: 'main', airline: 'LiverySelector', name: livery.name || `Livery ${index + 1}`,
                credits: livery.credits || '', texture: livery.texture, materials: livery.materials || null,
                index: base.index || [], parts: base.parts || [], labels: base.labels || {},
                defshader: base.defshader || [], meta: base, raw: livery
            });
        });
        const airlineObjects = Array.isArray(window.LiverySelector?.airlineobjs) ? window.LiverySelector.airlineobjs : [];
        for (const airline of airlineObjects) {
            if (!airline?.aircrafts) continue;
            const aircraft = airline.aircrafts[match.key] || airline.aircrafts[String(source.aircraftId ?? '')];
            if (!aircraft) continue;
            (aircraft.liveries || []).forEach((livery, index) => {
                if (!livery || !Array.isArray(livery.texture)) return;
                options.push({
                    source: 'airline', airline: airline.name || 'Virtual Airline', name: livery.name || `Livery ${index + 1}`,
                    credits: livery.credits || '', texture: livery.texture, materials: livery.materials || null,
                    index: base.index || [], parts: base.parts || [], labels: base.labels || {},
                    defshader: base.defshader || [], meta: base, raw: livery
                });
            });
        }
        return options;
    }

    function updateLiverySelect(source) {
        const select = $('gfe-livery-select');
        if (!select) return;
        select.replaceChildren();
        if (!source) {
            select.add(new Option('先に機体を選択してください', ''));
            state.currentLiveries = [];
            return;
        }
        const liveries = buildLiveryOptions(source);
        state.currentLiveries = liveries;
        select.add(new Option(liveries.length ? `塗装を選択 (${liveries.length})` : '登録塗装なし（機体のみ保存可）', ''));
        liveries.forEach((livery, index) => {
            const prefix = livery.source === 'airline' ? `[${livery.airline}] ` : '';
            select.add(new Option(prefix + livery.name, String(index)));
        });
        if (!window.LiverySelector) setStatus('Livery Selectorを起動後、「塗装一覧を更新」を押してください。');
        else if (!liveries.length) setStatus('この機体の登録塗装はありません。機体のみダウンロードできます。');
        else setStatus(`${liveries.length}件の塗装が見つかりました。`);
    }

    function glbToGltf(buffer) {
        const view = new DataView(buffer);
        if (view.byteLength < 20 || view.getUint32(0, true) !== 0x46546C67) throw new Error('GLBヘッダーが不正です');
        const version = view.getUint32(4, true);
        if (version !== 2) throw new Error(`GLB ${version}.0には未対応です（GLB 2.0が必要です）`);
        const declaredLength = view.getUint32(8, true);
        if (declaredLength > view.byteLength || declaredLength < 20) throw new Error('GLB宣言サイズが不正です');
        let offset = 12;
        let gltf = null;
        let binChunk = null;
        while (offset + 8 <= declaredLength) {
            const chunkLength = view.getUint32(offset, true);
            const chunkType = view.getUint32(offset + 4, true);
            const start = offset + 8;
            const end = start + chunkLength;
            if (end > declaredLength) throw new Error('GLBチャンクがファイルサイズを超えています');
            if (chunkType === 0x4E4F534A) {
                gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, chunkLength)).replace(/[\u0000\u0020]+$/g, ''));
            } else if (chunkType === 0x004E4942 && !binChunk) {
                binChunk = new Uint8Array(buffer.slice(start, end));
            }
            offset = end;
        }
        if (!gltf) throw new Error('GLBにJSONチャンクがありません');
        if (binChunk) {
            const index = (gltf.buffers || []).findIndex(item => item && !item.uri);
            if (index < 0) throw new Error('GLBのBINチャンクに対応するbufferがありません');
            const size = Number(gltf.buffers[index].byteLength || binChunk.byteLength);
            if (size > binChunk.byteLength) throw new Error('GLBのBINチャンクが宣言サイズより短いです');
            gltf.buffers[index] = {
                ...gltf.buffers[index],
                uri: bytesToDataURI(binChunk.subarray(0, size), 'application/octet-stream'),
                byteLength: size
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
            if (buffer.byteLength < 4) throw new Error('モデルファイルが空です');
            const bytes = new Uint8Array(buffer, 0, 4);
            const isGLB = bytes[0] === 0x67 && bytes[1] === 0x6C && bytes[2] === 0x54 && bytes[3] === 0x46;
            let gltf;
            if (isGLB) gltf = glbToGltf(buffer);
            else {
                const text = new TextDecoder().decode(buffer).replace(/^\uFEFF/, '').trim();
                if (!text) throw new Error('glTF JSONが空です');
                try { gltf = JSON.parse(text); }
                catch (e) { throw new Error(`glTF JSON解析失敗：${e.message}`); }
            }
            return {
                gltf,
                basePath: new URL('.', url).href,
                isGLB,
                sourceUrl: url,
                version: parseInt(gltf.asset?.version || gltf.version || '1', 10)
            };
        })();
        state.modelDocumentCache.set(url, task);
        if (state.modelDocumentCache.size > 8) {
            const oldest = state.modelDocumentCache.keys().next().value;
            if (oldest !== url) state.modelDocumentCache.delete(oldest);
        }
        try { return await task; }
        catch (e) { state.modelDocumentCache.delete(url); throw e; }
    }

    function deepClone(value) {
        if (typeof structuredClone === 'function') {
            try { return structuredClone(value); } catch (_) {}
        }
        return JSON.parse(JSON.stringify(value));
    }

    function blobToDataURI(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('リソースの読み込みに失敗しました'));
            reader.readAsDataURL(blob);
        });
    }

    async function fetchResourceDataURI(uri, basePath) {
        if (String(uri).startsWith('data:')) return uri;
        const absolute = safeURL(uri, basePath);
        if (!absolute) throw new Error(`リソースURLが不正です：${uri}`);
        if (state.resourceCache.has(absolute)) return state.resourceCache.get(absolute);
        const task = (async () => {
            const response = await fetch(absolute, { mode: 'cors', credentials: 'omit', cache: 'default' });
            if (!response.ok) throw new Error(`外部リソース取得失敗：HTTP ${response.status} (${absolute})`);
            return blobToDataURI(await response.blob());
        })();
        state.resourceCache.set(absolute, task);
        if (state.resourceCache.size > 64) {
            const oldest = state.resourceCache.keys().next().value;
            if (oldest !== absolute) state.resourceCache.delete(oldest);
        }
        try { return await task; }
        catch (e) { state.resourceCache.delete(absolute); throw e; }
    }

    async function imageURLToPNGDataURI(url) {
        const absolute = safeURL(url, `${LS_REPO}/`);
        if (!absolute) throw new Error('塗装画像URLが不正です');
        if (state.textureCache.has(absolute)) return state.textureCache.get(absolute);
        const task = (async () => {
            const response = await fetch(absolute, { mode: 'cors', credentials: 'omit', cache: 'default' });
            if (!response.ok) throw new Error(`塗装画像取得失敗：HTTP ${response.status}`);
            const blob = await response.blob();
            if (/^image\/(png|jpeg)$/i.test(blob.type)) return blobToDataURI(blob);
            let bitmap = null;
            let objectURL = null;
            try {
                if (window.createImageBitmap) bitmap = await createImageBitmap(blob);
                else {
                    objectURL = URL.createObjectURL(blob);
                    const image = new Image();
                    await new Promise((resolve, reject) => {
                        image.onload = resolve;
                        image.onerror = () => reject(new Error('塗装画像をデコードできません'));
                        image.src = objectURL;
                    });
                    bitmap = image;
                }
                const canvas = document.createElement('canvas');
                canvas.width = bitmap.width || bitmap.naturalWidth;
                canvas.height = bitmap.height || bitmap.naturalHeight;
                const context = canvas.getContext('2d');
                if (!context) throw new Error('PNG変換用Canvasを作成できません');
                context.drawImage(bitmap, 0, 0);
                const png = await new Promise((resolve, reject) => {
                    canvas.toBlob(result => result ? resolve(result) : reject(new Error('PNG変換に失敗しました')), 'image/png');
                });
                return blobToDataURI(png);
            } finally {
                if (bitmap && typeof bitmap.close === 'function') bitmap.close();
                if (objectURL) URL.revokeObjectURL(objectURL);
            }
        })();
        state.textureCache.set(absolute, task);
        try { return await task; }
        catch (e) { state.textureCache.delete(absolute); throw e; }
    }

    function mimeFromDataURI(uri) {
        return /^data:([^;,]+)/i.exec(String(uri || ''))?.[1] || 'image/png';
    }

    function uniqueID(object, base) {
        let id = base;
        let n = 1;
        while (Object.prototype.hasOwnProperty.call(object, id)) id = `${base}_${n++}`;
        return id;
    }

    function removeUnsupportedImageExtensions(texture) {
        if (!texture.extensions) return;
        const extensions = { ...texture.extensions };
        delete extensions.KHR_texture_basisu;
        delete extensions.EXT_texture_webp;
        if (Object.keys(extensions).length) texture.extensions = extensions;
        else delete texture.extensions;
    }

    function applyGLTF2Texture(gltf, dataURI) {
        gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
        gltf.textures = Array.isArray(gltf.textures) ? gltf.textures : [];
        const imageIndex = gltf.images.length;
        gltf.images.push({ name: 'Livery texture', uri: dataURI, mimeType: mimeFromDataURI(dataURI) });
        const map = new Map();
        let changed = 0;
        const replace = info => {
            if (!info || !Number.isInteger(info.index)) return;
            const oldIndex = info.index;
            const oldTexture = gltf.textures[oldIndex];
            if (!oldTexture) return;
            let newIndex = map.get(oldIndex);
            if (newIndex === undefined) {
                const texture = { ...oldTexture, source: imageIndex };
                removeUnsupportedImageExtensions(texture);
                newIndex = gltf.textures.length;
                gltf.textures.push(texture);
                map.set(oldIndex, newIndex);
            }
            info.index = newIndex;
            changed++;
        };

        // First preserve the model's own texture slots, sampler settings and UV-set choices.
        for (const material of gltf.materials || []) {
            replace(material.pbrMetallicRoughness?.baseColorTexture);
            replace(material.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture);
            const commonDiffuse = material.extensions?.KHR_materials_common?.values?.diffuse;
            if (commonDiffuse && typeof commonDiffuse === 'object') replace(commonDiffuse);
        }
        if (changed > 0) return changed;

        // Some GeoFS aircraft have UV coordinates but no baseColorTexture slot at all.
        // Add a texture and connect it to the primitives instead of aborting the export.
        const textureIndex = gltf.textures.length;
        gltf.textures.push({ source: imageIndex });
        gltf.materials = Array.isArray(gltf.materials) ? gltf.materials : [];
        const materialVariant = new Map();
        const materialUvSet = new Map();
        let texturedPrimitives = 0;
        let primitivesWithoutUV = 0;

        const findUVSet = primitive => {
            // TEXCOORD may be represented in the ordinary accessor map or in a
            // compression extension on older/exported GeoFS aircraft models.
            const attributeNames = new Set([
                ...Object.keys(primitive?.attributes || {}),
                ...Object.keys(primitive?.extensions?.KHR_draco_mesh_compression?.attributes || {})
            ]);
            const sets = [...attributeNames]
                .map(key => /^TEXCOORD_(\d+)$/.exec(key))
                .filter(Boolean)
                .map(match => Number(match[1]))
                .sort((a, b) => a - b);
            return sets.includes(0) ? 0 : (sets.length ? sets[0] : null);
        };

        const hasValidDiffuseTexture = material => {
            const base = material?.pbrMetallicRoughness?.baseColorTexture;
            const legacy = material?.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
            return !!(
                (base && Number.isInteger(base.index) && gltf.textures[base.index]) ||
                (legacy && Number.isInteger(legacy.index) && gltf.textures[legacy.index])
            );
        };

        for (const mesh of gltf.meshes || []) {
            for (const primitive of mesh.primitives || []) {
                const uvSet = findUVSet(primitive);
                if (uvSet === null) {
                    primitivesWithoutUV++;
                    continue;
                }

                let materialIndex = Number.isInteger(primitive.material) ? primitive.material : -1;
                let material = materialIndex >= 0 ? gltf.materials[materialIndex] : null;
                if (!material) {
                    material = {
                        name: `Livery material ${gltf.materials.length + 1}`,
                        pbrMetallicRoughness: {
                            baseColorTexture: { index: textureIndex, texCoord: uvSet }
                        }
                    };
                    materialIndex = gltf.materials.length;
                    gltf.materials.push(material);
                    primitive.material = materialIndex;
                    texturedPrimitives++;
                    continue;
                }

                // Keep intentional texture slots untouched; this path is only for models
                // that had no valid diffuse/base-color slot anywhere in the file.
                const key = `${materialIndex}:${uvSet}`;
                let targetIndex = materialVariant.get(key);
                if (targetIndex === undefined) {
                    const originalUv = materialUvSet.get(materialIndex);
                    if (originalUv === undefined) {
                        targetIndex = materialIndex;
                        materialUvSet.set(materialIndex, uvSet);
                    } else if (originalUv === uvSet) {
                        targetIndex = materialIndex;
                    } else {
                        const clone = deepClone(material);
                        clone.name = `${material.name || `Material ${materialIndex + 1}`} (Livery UV${uvSet})`;
                        targetIndex = gltf.materials.length;
                        gltf.materials.push(clone);
                    }
                    materialVariant.set(key, targetIndex);
                }

                const target = gltf.materials[targetIndex];
                const specGloss = target.extensions?.KHR_materials_pbrSpecularGlossiness;
                if (specGloss) {
                    specGloss.diffuseTexture = { index: textureIndex, texCoord: uvSet };
                } else {
                    target.pbrMetallicRoughness = target.pbrMetallicRoughness || {};
                    target.pbrMetallicRoughness.baseColorTexture = { index: textureIndex, texCoord: uvSet };
                }
                if (targetIndex !== materialIndex) primitive.material = targetIndex;
                texturedPrimitives++;
            }
        }

        if (texturedPrimitives === 0) {
            // Remove the unused texture/image added above so the diagnostic is accurate.
            gltf.textures.pop();
            gltf.images.pop();
            if (primitivesWithoutUV > 0) {
                throw new Error(`このglTF 2.0モデルには既存のBase Colorテクスチャ参照がなく、UV（TEXCOORD_0等）も検出できませんでした（UVなしプリミティブ: ${primitivesWithoutUV}）。塗装を正しい位置へ貼るにはUVが必要です。元モデルのダウンロードは続行できます。`);
            }
            throw new Error('glTF 2.0モデルに塗装を割り当てられるmesh primitiveがありません。元モデルのダウンロードは続行できます。');
        }
        return texturedPrimitives;
    }

    function applyGLTF1Texture(gltf, dataURI) {
        gltf.images = gltf.images && !Array.isArray(gltf.images) ? gltf.images : {};
        gltf.textures = gltf.textures && !Array.isArray(gltf.textures) ? gltf.textures : {};
        gltf.materials = gltf.materials && !Array.isArray(gltf.materials) ? gltf.materials : {};
        const imageId = uniqueID(gltf.images, 'livery_image');
        const textureId = uniqueID(gltf.textures, 'livery_texture');
        gltf.images[imageId] = { uri: dataURI, mimeType: mimeFromDataURI(dataURI) };
        gltf.textures[textureId] = { source: imageId };
        let changed = 0;
        const remap = value => {
            if (typeof value === 'string' && gltf.textures[value]) { changed++; return textureId; }
            if (value && typeof value === 'object' && typeof value.index === 'string' && gltf.textures[value.index]) {
                changed++;
                return { ...value, index: textureId };
            }
            return value;
        };
        for (const material of Object.values(gltf.materials)) {
            if (material.values?.diffuse !== undefined) material.values.diffuse = remap(material.values.diffuse);
            const common = material.extensions?.KHR_materials_common;
            if (common?.values?.diffuse !== undefined) common.values.diffuse = remap(common.values.diffuse);
        }
        return changed;
    }

    function applyLiveryTexture(gltf, dataURI) {
        const version = parseInt(gltf.asset?.version || gltf.version || '1', 10);
        const changed = version >= 2 ? applyGLTF2Texture(gltf, dataURI) : applyGLTF1Texture(gltf, dataURI);
        if (!changed) throw new Error(`このモデルに差し替え可能なDiffuse / Base Colorスロットがありません（glTF ${version >= 2 ? '2.0' : '1.x'}）`);
        return changed;
    }

    function applyGLTF2TextureByIndex(gltf, textureIndex, imageIndex) {
        if (!Array.isArray(gltf.textures) || !Number.isInteger(textureIndex) || !gltf.textures[textureIndex]) return false;
        const replacement = { ...gltf.textures[textureIndex], source: imageIndex };
        removeUnsupportedImageExtensions(replacement);
        gltf.textures[textureIndex] = replacement;
        return true;
    }

    function buildLiverySlotOverrides(livery) {
        const meta = livery?.meta || {};
        const textureGroups = Array.isArray(livery?.texture) ? livery.texture : [];
        const indices = Array.isArray(livery?.index) ? livery.index : (Array.isArray(meta.index) ? meta.index : []);
        const parts = Array.isArray(livery?.parts) ? livery.parts : (Array.isArray(meta.parts) ? meta.parts : []);
        const labels = meta.labels || livery?.labels || {};
        const groups = Array.isArray(labels) && labels.every(Array.isArray)
            ? labels.map((slots, index) => [String(index), slots])
            : Object.entries(labels);
        const overrides = [];

        // This mirrors LiverySelector's generateTextureList(): each label's
        // texture is expanded to every texture-slot index listed for that label.
        if (groups.length) {
            groups.forEach(([label, slots], groupIndex) => {
                const textureValue = textureGroups[groupIndex];
                if (!Array.isArray(slots) || textureValue === undefined) return;
                for (const rawSlot of slots) {
                    const slotIndex = Number(rawSlot);
                    if (!Number.isInteger(slotIndex) || slotIndex < 0) continue;
                    overrides.push({
                        label: String(label),
                        slotIndex,
                        textureIndex: Number(indices[slotIndex]),
                        partIndex: Number(parts[slotIndex]),
                        value: textureValue
                    });
                }
            });
        } else if (textureGroups.length === indices.length && indices.length) {
            // Legacy database format where one livery texture already equals one model slot.
            for (let i = 0; i < textureGroups.length; i++) {
                overrides.push({
                    label: String(i), slotIndex: i,
                    textureIndex: Number(indices[i]), partIndex: Number(parts[i]), value: textureGroups[i]
                });
            }
        }
        return { overrides, hasLabelMap: groups.length > 0 };
    }

    function applyLiveryMaterialColors(gltf, livery, source, slotOverrides) {
        const definitions = Array.isArray(livery?.materials) ? livery.materials : Object.values(livery?.materials || {});
        const rootPartIndex = Number.isInteger(source?.rootPartIndex) ? source.rootPartIndex : null;
        const materials = Array.isArray(gltf.materials) ? gltf.materials : [];
        const applied = new Set();
        let changed = 0;

        for (const slot of slotOverrides) {
            const entry = slot.value;
            if (!entry || typeof entry !== 'object' || entry.material === undefined) continue;
            if (rootPartIndex !== null && Number.isFinite(slot.partIndex) && slot.partIndex !== rootPartIndex) continue;
            const definition = definitions[Number(entry.material)];
            if (!definition?.name) continue;
            const property = Object.keys(definition).find(key => key !== 'name');
            const values = property ? definition[property] : null;
            if (!property || !Array.isArray(values)) continue;

            for (const material of materials) {
                if (material.name !== definition.name) continue;
                const key = `${material.name}:${property}`;
                if (applied.has(key)) continue;
                const common = material.extensions?.KHR_materials_common?.values;
                const specGloss = material.extensions?.KHR_materials_pbrSpecularGlossiness;
                if (common) {
                    common[property] = values.slice();
                } else if ((property === 'diffuse' || property === 'baseColorFactor') && specGloss) {
                    specGloss.diffuseFactor = values.length >= 4 ? values.slice(0, 4) : [...values.slice(0, 3), 1];
                } else if (property === 'diffuse' || property === 'baseColorFactor') {
                    material.pbrMetallicRoughness = material.pbrMetallicRoughness || {};
                    material.pbrMetallicRoughness.baseColorFactor = values.length >= 4
                        ? values.slice(0, 4)
                        : [...values.slice(0, 3), 1];
                } else if (property === 'emission' || property === 'emissiveFactor') {
                    material.emissiveFactor = values.slice(0, 3);
                } else if (property === 'metallicFactor' || property === 'roughnessFactor') {
                    material.pbrMetallicRoughness = material.pbrMetallicRoughness || {};
                    material.pbrMetallicRoughness[property] = Number(values[0]);
                } else {
                    continue;
                }
                applied.add(key);
                changed++;
            }
        }
        return changed;
    }

    async function applyLiverySelectorMappings(gltf, livery, source) {
        if (parseInt(gltf.asset?.version || gltf.version || '1', 10) < 2) {
            return { textures: 0, materials: 0, targetedSlots: 0, totalSlots: 0, hasMetadata: false };
        }

        const { overrides, hasLabelMap } = buildLiverySlotOverrides(livery);
        const rootPartIndex = Number.isInteger(source?.rootPartIndex) ? source.rootPartIndex : null;
        const targeted = overrides.filter(slot => rootPartIndex === null || !Number.isFinite(slot.partIndex) || slot.partIndex === rootPartIndex);
        const validTextureMappings = targeted.filter(slot =>
            typeof slot.value === 'string' && slot.value.trim() &&
            Number.isInteger(slot.textureIndex) && slot.textureIndex >= 0 && !!gltf.textures?.[slot.textureIndex]
        );

        let textureChanges = 0;
        if (validTextureMappings.length) {
            // Fetch distinct image maps concurrently, then preserve LiverySelector's
            // exact label -> part -> texture-index assignment.
            const uniqueURLs = [...new Set(validTextureMappings.map(slot => safeURL(slot.value.trim(), `${LS_REPO}/`)).filter(Boolean))];
            const dataURIs = await Promise.all(uniqueURLs.map(url => imageURLToPNGDataURI(url)));
            gltf.images = Array.isArray(gltf.images) ? gltf.images : [];
            const imageIndices = new Map();
            uniqueURLs.forEach((url, i) => {
                const imageIndex = gltf.images.length;
                gltf.images.push({ name: 'LiverySelector texture', uri: dataURIs[i], mimeType: mimeFromDataURI(dataURIs[i]) });
                imageIndices.set(url, imageIndex);
            });
            for (const slot of validTextureMappings) {
                const url = safeURL(slot.value.trim(), `${LS_REPO}/`);
                if (url && applyGLTF2TextureByIndex(gltf, slot.textureIndex, imageIndices.get(url))) textureChanges++;
            }
        }

        const materialChanges = applyLiveryMaterialColors(gltf, livery, source, targeted);
        return {
            textures: textureChanges,
            materials: materialChanges,
            targetedSlots: targeted.length,
            totalSlots: overrides.length,
            hasMetadata: hasLabelMap || overrides.length > 0
        };
    }

    async function applySelectedLivery(gltf, livery, source) {
        let mapped = { textures: 0, materials: 0, targetedSlots: 0, totalSlots: 0, hasMetadata: false };
        let mappingError = '';
        try {
            mapped = await applyLiverySelectorMappings(gltf, livery, source);
            if (mapped.textures || mapped.materials) return { ...mapped, warning: '' };
        } catch (e) {
            mappingError = e?.message || String(e);
            warn('LiverySelector slot mapping failed; trying atlas fallback:', e);
        }

        const partMismatch = mapped.hasMetadata && mapped.totalSlots > 0 && mapped.targetedSlots === 0;
        if (partMismatch) {
            return {
                ...mapped,
                warning: `選択したモデルパーツ（part ${source.rootPartIndex}）にはこの塗装の割り当てがありません。別パーツ用の画像を誤って貼らず、元モデルを保存します。`
            };
        }
        const rawTexture = getPrimaryLiveryTexture(livery);
        if (!rawTexture) {
            const reason = partMismatch
                ? `選択したモデルパーツ（part ${source.rootPartIndex}）に塗装の割り当てがありません。`
                : `「${livery?.name || '選択した塗装'}」に使用可能な画像・マテリアル情報がありません。`;
            return { ...mapped, warning: [reason, mappingError].filter(Boolean).join(' / ') };
        }

        const textureURL = safeURL(rawTexture, `${LS_REPO}/`);
        if (!textureURL) return { ...mapped, warning: ['塗装画像URLを解決できません。', mappingError].filter(Boolean).join(' / ') };
        try {
            const dataURI = await imageURLToPNGDataURI(textureURL);
            const textureChanges = applyLiveryTexture(gltf, dataURI);
            return { textures: textureChanges, materials: 0, targetedSlots: 0, totalSlots: 0, hasMetadata: false, warning: '' };
        } catch (e) {
            // Never block the base-model export just because a particular model
            // cannot accept the selected livery atlas (e.g. missing UV accessors).
            return { ...mapped, warning: [e?.message || String(e), mappingError].filter(Boolean).join(' / ') };
        }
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
            const direct = textures[i];
            if (typeof direct === 'string' && direct.trim()) return direct.trim();
            if (Array.isArray(slots)) {
                for (const rawIndex of slots) {
                    const value = textures[Number(rawIndex)];
                    if (typeof value === 'string' && value.trim()) return value.trim();
                }
            }
        }
        for (let i = 0; i < textures.length; i++) {
            const value = textures[i];
            const label = entries[i]?.[0] || '';
            if (typeof value === 'string' && value.trim() && !bad.test(label)) return value.trim();
        }
        return '';
    }

    function arrayOrObjectValues(value) {
        return Array.isArray(value) ? value : Object.values(value || {});
    }

    async function embedExternalResources(gltf, basePath) {
        const isV2 = parseInt(gltf.asset?.version || gltf.version || '1', 10) >= 2;
        const buffers = isV2 ? (Array.isArray(gltf.buffers) ? gltf.buffers : []) : Object.values(gltf.buffers || {});
        const images = isV2 ? (Array.isArray(gltf.images) ? gltf.images : []) : Object.values(gltf.images || {});
        const shaders = isV2 ? [] : Object.values(gltf.shaders || {});

        // Fetch external buffers, images and legacy shader sources concurrently. Existing bufferView images remain
        // in their original binary buffer, avoiding an unnecessary decode/re-encode cycle.
        const tasks = [];
        for (const buffer of buffers) {
            if (buffer?.uri && !String(buffer.uri).startsWith('data:')) {
                tasks.push(fetchResourceDataURI(buffer.uri, basePath).then(uri => { buffer.uri = uri; }));
            }
        }
        for (const image of images) {
            if (image?.uri && !String(image.uri).startsWith('data:')) {
                tasks.push(fetchResourceDataURI(image.uri, basePath).then(uri => {
                    image.uri = uri;
                    if (!image.mimeType) image.mimeType = mimeFromDataURI(uri);
                }));
            }
        }
        for (const shader of shaders) {
            if (shader?.uri && !String(shader.uri).startsWith('data:')) {
                tasks.push(fetchResourceDataURI(shader.uri, basePath).then(uri => { shader.uri = uri; }));
            }
        }
        await Promise.all(tasks);

        // Reject unresolved external resources rather than creating a broken download.
        for (const buffer of buffers) {
            if (buffer && (!buffer.uri || !String(buffer.uri).startsWith('data:'))) {
                throw new Error('外部bufferをモデル内に埋め込めませんでした');
            }
        }
        for (const image of images) {
            if (image && !image.uri && image.bufferView === undefined) {
                throw new Error('URIもbufferViewもない画像データがあります');
            }
        }
        return gltf;
    }

    function align4(value) { return (value + 3) & ~3; }

    async function buildGLB(gltf) {
        const version = parseInt(gltf.asset?.version || '1', 10);
        if (version < 2) throw new Error('glTF 1.xはGLB 2.0へ直接保存できません。glTF形式で出力してください');

        const buffers = Array.isArray(gltf.buffers) ? gltf.buffers : [];
        const oldBufferBytes = await Promise.all(buffers.map(async buffer => {
            if (!buffer?.uri) return new Uint8Array(0);
            if (String(buffer.uri).startsWith('data:')) return dataURIToBytes(buffer.uri).bytes;
            throw new Error(`GLB化前にbufferを埋め込めませんでした：${buffer.uri}`);
        }));

        const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
        let totalLength = 0;
        const bases = [];
        for (let i = 0; i < oldBufferBytes.length; i++) {
            totalLength = align4(totalLength);
            bases[i] = totalLength;
            totalLength += oldBufferBytes[i].byteLength;
        }
        for (const view of bufferViews) {
            const oldIndex = Number(view.buffer || 0);
            if (oldIndex >= bases.length) throw new Error('bufferViewが存在しないbufferを参照しています');
            view.byteOffset = (view.byteOffset || 0) + (bases[oldIndex] || 0);
            view.buffer = 0;
        }

        // Images that were embedded as data URIs are packed into the GLB BIN chunk.
        const images = Array.isArray(gltf.images) ? gltf.images : [];
        const imagePayloads = [];
        for (const image of images) {
            if (!image || !image.uri) continue;
            if (!String(image.uri).startsWith('data:')) throw new Error(`GLBに外部画像URIが残っています：${image.uri}`);
            const parsed = dataURIToBytes(image.uri);
            totalLength = align4(totalLength);
            const imageOffset = totalLength;
            totalLength += parsed.bytes.byteLength;
            const viewIndex = bufferViews.length;
            bufferViews.push({ buffer: 0, byteOffset: imageOffset, byteLength: parsed.bytes.byteLength });
            image.bufferView = viewIndex;
            image.mimeType = image.mimeType || parsed.mimeType;
            delete image.uri;
            imagePayloads.push({ offset: imageOffset, bytes: parsed.bytes });
        }

        totalLength = align4(totalLength);
        const binBytes = new Uint8Array(totalLength);
        oldBufferBytes.forEach((bytes, index) => binBytes.set(bytes, bases[index] || 0));
        for (const item of imagePayloads) binBytes.set(item.bytes, item.offset);

        gltf.buffers = totalLength ? [{ byteLength: totalLength }] : [];
        if (totalLength) {
            for (const view of bufferViews) view.buffer = 0;
            gltf.bufferViews = bufferViews;
        } else {
            delete gltf.bufferViews;
        }

        const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
        const jsonPaddedLength = align4(jsonBytes.byteLength);
        const binPaddedLength = totalLength ? align4(binBytes.byteLength) : 0;
        const totalFileLength = 12 + 8 + jsonPaddedLength + (totalLength ? 8 + binPaddedLength : 0);
        const out = new Uint8Array(totalFileLength);
        const view = new DataView(out.buffer);
        view.setUint32(0, 0x46546C67, true);
        view.setUint32(4, 2, true);
        view.setUint32(8, totalFileLength, true);
        view.setUint32(12, jsonPaddedLength, true);
        view.setUint32(16, 0x4E4F534A, true);
        out.fill(0x20, 20, 20 + jsonPaddedLength);
        out.set(jsonBytes, 20);
        if (totalLength) {
            const binHeader = 20 + jsonPaddedLength;
            view.setUint32(binHeader, binPaddedLength, true);
            view.setUint32(binHeader + 4, 0x004E4942, true);
            out.set(binBytes, binHeader + 8);
        }
        return new Blob([out], { type: 'model/gltf-binary' });
    }

    function createDownload(blob, filename) {
        if (state.downloadURL) {
            try { URL.revokeObjectURL(state.downloadURL); } catch (_) {}
        }
        const url = URL.createObjectURL(blob);
        state.downloadURL = url;

        // Keep a visible direct link as a fallback for mobile browsers that block
        // programmatic downloads after asynchronous model/texture processing.
        const link = $('gfe-download-link');
        if (link) {
            link.href = url;
            link.download = filename;
            link.textContent = `保存する：${filename}`;
            link.style.display = 'block';
        }

        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.rel = 'noopener';
        anchor.style.position = 'fixed';
        anchor.style.left = '-10000px';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        // The object URL remains valid while the visible save link is shown.
    }

    function cleanFilename(value) {
        return String(value || 'GeoFS_Model').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').replace(/\s+/g, '_').slice(0, 90);
    }

    function updateFormatControl(modelDoc) {
        const select = $('gfe-format');
        if (!select || !modelDoc) return;
        const glbOption = Array.from(select.options).find(option => option.value === 'glb');
        if (glbOption) glbOption.disabled = modelDoc.version < 2;
        if (modelDoc.version < 2 && select.value === 'glb') select.value = 'auto';
        const info = $('gfe-output-info');
        if (info) {
            const sourceFormat = modelDoc.isGLB ? 'GLB 2.0' : `glTF ${modelDoc.version >= 2 ? '2.0' : '1.x'}`;
            info.textContent = `元モデル：${sourceFormat}。GLB出力はglTF 2.0以降で選択できます。外部バッファ・画像はファイル内に埋め込みます。`;
        }
    }

    async function exportSelectedModel() {
        if (state.exporting) return;
        const source = state.selectedSource;
        if (!source?.modelUrl) throw new Error('先に機体カタログから機体を選択してください');

        const select = $('gfe-livery-select');
        const liveryValue = select?.value ?? '';
        const livery = liveryValue === '' ? null : state.currentLiveries[Number(liveryValue)];
        const button = $('gfe-export');
        state.exporting = true;
        if (button) { button.disabled = true; button.textContent = '処理中…'; }

        try {
            setStatus(`${source.aircraftName}：モデルを取得しています…`);
            const modelDoc = state.modelTaskUrl === source.modelUrl && state.modelTask
                ? await state.modelTask
                : await loadModelDocument(source.modelUrl);
            updateFormatControl(modelDoc);
            const gltf = deepClone(modelDoc.gltf);
            let appliedTextures = 0;
            let appliedMaterials = 0;
            let liveryName = '';
            let liveryWarning = '';

            if (livery) {
                setStatus(`${livery.name}：Livery Selectorのパーツ・テクスチャ割り当てを解析しています…`);
                const applied = await applySelectedLivery(gltf, livery, source);
                appliedTextures = applied.textures || 0;
                appliedMaterials = applied.materials || 0;
                liveryWarning = applied.warning || '';
                liveryName = livery.name || 'Livery';
                if (!appliedTextures && !appliedMaterials && !liveryWarning) {
                    liveryWarning = '塗装に対応するマテリアル／テクスチャが見つかりませんでした。';
                }
                if (liveryWarning) warn('livery not applied; exporting source model instead:', liveryWarning);
            }

            setStatus('モデル内の外部テクスチャ・バッファをまとめています…');
            await embedExternalResources(gltf, modelDoc.basePath);

            let blob;
            const requestedFormat = $('gfe-format')?.value || 'auto';
            const extension = requestedFormat === 'auto' ? (modelDoc.isGLB ? 'glb' : 'gltf') : requestedFormat;
            if (extension === 'glb') {
                if (modelDoc.version < 2) throw new Error('glTF 1.xモデルはGLB 2.0へ出力できません。出力形式を「自動」または「glTF」にしてください');
                blob = await buildGLB(gltf);
            } else {
                blob = new Blob([JSON.stringify(gltf)], { type: 'model/gltf+json' });
            }

            const suffix = liveryName
                ? `_${cleanFilename(liveryName)}${liveryWarning ? '_LiveryNotApplied' : ''}`
                : '_Original';
            const filename = `${cleanFilename(source.aircraftName)}${suffix}.${extension}`;
            createDownload(blob, filename);
            const mb = (blob.size / (1024 * 1024)).toFixed(2);
            if (liveryWarning) {
                setStatus(`モデルはダウンロード可能です：${filename}（${mb} MB）。ただし塗装は適用できなかったため、元モデルで出力しました。理由：${liveryWarning} 下の「保存する」をタップしてください。`, true);
            } else {
                setStatus(`保存ファイルを準備しました：${filename}（${mb} MB / テクスチャ ${appliedTextures}箇所・マテリアル ${appliedMaterials}箇所）。下の保存リンクをタップして保存できます。`);
            }
            log('exported', { filename, size: blob.size, format: extension, appliedTextures, appliedMaterials, liveryWarning });
        } finally {
            state.exporting = false;
            if (button) { button.disabled = false; button.textContent = 'モデルをダウンロード'; }
        }
    }

    function fillAircraftSelect(filterText = '') {
        const select = $('gfe-aircraft-select');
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
        if (!state.selectedSource) setStatus(`全${state.catalog.length}機体を読み込みました。機体を選択してください。`);
    }

    async function selectAircraftById(id) {
        const entry = state.catalog.find(item => item.id === String(id));
        if (!entry) throw new Error('選択した機体がカタログにありません');
        setStatus(`${entry.name}：機体データを取得しています…`);
        const descriptor = await fetchAircraftDescriptor(entry);
        const candidates = collectModelCandidates(descriptor.definition, descriptor.basePath);
        if (!candidates.length) throw new Error(`${entry.name}：GLTF / GLBモデルが機体定義にありません`);
        const root = candidates[0];
        state.selectedSource = {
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
        updateLiverySelect(state.selectedSource);
        state.modelTaskUrl = root.url;
        state.modelTask = loadModelDocument(root.url);
        state.modelTask.then(modelDoc => {
            if (state.selectedSource?.modelUrl === root.url) {
                updateFormatControl(modelDoc);
                setStatus(`${entry.name}のモデルを先読みしました。塗装を選んでダウンロードできます。`);
            }
        }).catch(e => {
            if (state.selectedSource?.modelUrl === root.url) setStatus(`モデルの先読み失敗：${e.message}`, true);
        });
        const fileType = /\.glb(?:[?#].*)?$/i.test(root.url) ? 'GLB' : 'glTF';
        setStatus(`${entry.name}を選択しました（${candidates.length}パーツ / 主モデル ${fileType}）。モデルを先読みしています…`);
        log('aircraft selected', state.selectedSource);
    }

    function addUI() {
        if ($(PANEL_ID)) $(PANEL_ID).remove();
        const style = make('style');
        style.textContent = `
            #${PANEL_ID}{position:fixed;left:8px;bottom:8px;z-index:999999;background:rgba(13,18,25,.97);color:#eef3f8;border:1px solid #536170;border-radius:9px;width:min(330px,calc(100vw - 16px));max-height:68vh;overflow:hidden;font:12px/1.35 Arial,sans-serif;box-shadow:0 8px 30px #0009}
            #${PANEL_ID} *{box-sizing:border-box} #${PANEL_ID} button,#${PANEL_ID} input,#${PANEL_ID} select{font:inherit}
            #${PANEL_ID} button{background:#244c70;color:#fff;border:1px solid #547a9b;border-radius:5px;padding:7px 9px;cursor:pointer;min-height:32px;width:100%}
            #${PANEL_ID} button:disabled{opacity:.55;cursor:wait}
            #${PANEL_ID} input:not([type=range]),#${PANEL_ID} select{width:100%;background:#1f2933;color:#fff;border:1px solid #566575;border-radius:4px;padding:7px;min-width:0}
            #${PANEL_ID} label{display:block;margin:7px 0 3px;color:#c8d3de;font-size:11px}
            #${PANEL_ID} .gfe-body{padding:9px;overflow:auto;max-height:calc(68vh - 38px)}
            #${PANEL_ID} .gfe-head{display:flex;align-items:center;justify-content:space-between;background:#18232e;padding:8px 10px;border-bottom:1px solid #536170}
            #${PANEL_ID} .gfe-head strong{font-size:13px} #${PANEL_ID} .gfe-small{font-size:10px;color:#b8c4d0}
            #${PANEL_ID} .gfe-row{display:flex;gap:6px;margin-top:7px} #${PANEL_ID} .gfe-row>*{flex:1;min-width:0}
            #${PANEL_ID} details{border:1px solid #435261;border-radius:6px;margin-top:7px;padding:6px 8px}
            #${PANEL_ID} summary{cursor:pointer;color:#c8d3de;font-size:11px;padding:2px 0}
            #gfe-status{padding:7px;background:#101820;border-radius:4px;margin-top:8px;min-height:32px;overflow-wrap:anywhere;font-size:10px}
            @media(max-width:520px){#${PANEL_ID}{left:4px;bottom:4px;width:calc(100vw - 8px);max-height:65vh} #${PANEL_ID} .gfe-body{max-height:calc(65vh - 38px)}}
        `;
        document.head.appendChild(style);

        const panel = make('div', { id: PANEL_ID });
        const header = make('div', { className: 'gfe-head' });
        header.append(make('strong', {}, 'GeoFS Model Exporter'));
        const collapse = make('button', { type: 'button', title: '折りたたむ' }, '−');
        collapse.style.width = '32px';
        const body = make('div', { className: 'gfe-body' });
        collapse.addEventListener('click', () => {
            const hidden = body.style.display === 'none';
            body.style.display = hidden ? 'block' : 'none';
            collapse.textContent = hidden ? '−' : '+';
        });
        header.append(collapse);
        panel.append(header, body);

        body.append(make('div', { className: 'gfe-small' }, '全GeoFS機体カタログからモデルを選択し、塗装適用後のGLTF / GLBを保存します。適用できない場合も元モデルの保存は続行します。'));
        const picker = make('details', { open: true });
        picker.append(make('summary', {}, '機体・塗装を選択'));
        picker.append(make('label', {}, '機体カタログ（全モデル）'));
        picker.append(make('input', { id: 'gfe-aircraft-filter', type: 'search', placeholder: '機体名・IDで検索' }));
        picker.append(make('select', { id: 'gfe-aircraft-select' }));
        picker.append(make('label', {}, 'Livery Selector 塗装'));
        picker.append(make('select', { id: 'gfe-livery-select' }));
        const refreshRow = make('div', { className: 'gfe-row' });
        refreshRow.append(make('button', { id: 'gfe-refresh-livery', type: 'button' }, '塗装一覧を更新'));
        picker.append(refreshRow);
        body.append(picker);

        const exportButton = make('button', { id: 'gfe-export', type: 'button' }, 'モデルをダウンロード');
        exportButton.style.marginTop = '9px';
        exportButton.style.background = '#28633f';
        exportButton.style.borderColor = '#4b9a6a';
        body.append(exportButton);
        const downloadLink = make('a', { id: 'gfe-download-link', href: '#', download: '', style: 'display:none;margin-top:7px;padding:9px 10px;text-align:center;background:#1d5035;border:1px solid #4b9a6a;border-radius:5px;color:#fff;text-decoration:none;overflow-wrap:anywhere;' }, '保存する');
        body.append(downloadLink);

        const options = make('details');
        options.append(make('summary', {}, '詳細オプション・出力形式'));
        options.append(make('label', {}, '保存形式'));
        const formatSelect = make('select', { id: 'gfe-format' });
        formatSelect.add(new Option('元モデルに合わせる（自動）', 'auto'));
        formatSelect.add(new Option('GLB 2.0（単一バイナリ）', 'glb'));
        formatSelect.add(new Option('glTF（単一JSON・内部埋め込み）', 'gltf'));
        options.append(formatSelect);
        options.append(make('div', { id: 'gfe-output-info', className: 'gfe-small' }, 'GLB 2.0またはglTFで保存できます。外部バッファ・画像は可能な限りファイル内に埋め込みます。'));
        options.append(make('div', { className: 'gfe-small' }, '形状・頂点・UV・バッファを保持。Livery Selectorのパーツ別texture indexを優先し、必要に応じてUV付き面へBase Colorスロットを追加します。'));
        body.append(options);
        body.append(make('div', { id: 'gfe-status' }, 'GeoFSを確認しています…'));
        document.body.appendChild(panel);

        $('gfe-aircraft-filter').addEventListener('input', () => fillAircraftSelect($('gfe-aircraft-filter').value));
        $('gfe-aircraft-select').addEventListener('change', async event => {
            if (!event.target.value) return;
            try { await selectAircraftById(event.target.value); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
        $('gfe-refresh-livery').addEventListener('click', () => {
            try {
                if (!state.selectedSource) throw new Error('先に機体カタログから機体を選択してください');
                updateLiverySelect(state.selectedSource);
                setStatus('塗装一覧を更新しました。');
            } catch (e) { setStatus(e.message, true); }
        });
        $('gfe-export').addEventListener('click', async () => {
            try { await exportSelectedModel(); }
            catch (e) { error(e); setStatus(e.message, true); }
        });
    }

    async function init() {
        try {
            await waitForGeoFS();
            state.catalog = getAircraftCatalog().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
            addUI();
            fillAircraftSelect();
            updateLiverySelect(null);
            log(`ready: ${state.catalog.length} aircraft entries`);
        } catch (e) {
            error(e);
            alert(`${PREFIX} ${e.message}`);
        }
    }

    init();
})();
