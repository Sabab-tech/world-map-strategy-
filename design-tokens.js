/**
 * ============================================================================
 * AAA GEOPOLITICAL STRATEGY GAME - DESIGN TOKEN SYSTEM v10.0
 * ============================================================================
 */
window.OmegaDesign = {
    colors: {
        background: "#07111F",
        panel: "#101B30",
        gold: "#C9A227",
        cyan: "#00A8C6",
        success: "#2ECC71",
        warning: "#F1C40F",
        danger: "#E74C3C"
    },
    spacing: {
        tiny: "4px",
        small: "8px",
        medium: "16px",
        large: "24px",
        huge: "40px"
    },
    radius: {
        small: "4px",
        medium: "8px",
        large: "14px"
    },
    animation: {
        fast: "150ms",
        normal: "300ms",
        slow: "600ms"
    },
    layout: {
        headerHeight: 70,
        navigationHeight: 60,
        maxWidth: "1400px"
    }
};

console.log("[OMEGA DESIGN TOKENS] System loaded successfully.");

/**
 * Global Resilient Fetch Utility for JSON resources with multiple path attempts and retries
 */
window.fetchResilient = async function(filename, options) {
    options = options && typeof options === 'object' ? options : {};
    if (!filename) return null;
    const cleanName = filename.replace(/^\/+/, '');
    const signal = options.signal || null;
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    // Canonical session datasets must not be re-downloaded through this legacy
    // retry wrapper with a fresh ?v=Date.now() URL on every consumer call.
    const canonicalAssetName = cleanName.split(/[?#]/, 1)[0].replace(/^\.\//, '');
    const sharedAssetPattern = /^(?:countries|cities|population|economy|society|omega_home_ministry_country_police_baseline_v1|resources|resources_2|resource_site_reserve_simulation_v1|economy_global_profiles_v1|minister_country_roster_manifest_v1|country_general_data_registry_v1|country_sector_profiles_v1|country_factory_starting_baseline_v1|country_private_factory_starting_baseline_v1|resource_industrial_catalog_v1|resource_country_resource_context_index|country_sector_profile_schema_v1|omega_ui_photo_asset_catalog_v1)\.json$/i;
    const sharedJsonLoader = window.OmegaSharedJsonAssetLoader;
    if (sharedAssetPattern.test(canonicalAssetName) && sharedJsonLoader &&
        typeof sharedJsonLoader.load === 'function') {
        if (signal && signal.aborted) {
            const aborted = new Error('FETCH_ABORTED:' + cleanName);
            aborted.name = 'AbortError';
            throw aborted;
        }
        let abortHandler = null;
        try {
            const sharedRequest = sharedJsonLoader.load(cleanName);
            let data;
            if (signal && typeof signal.addEventListener === 'function') {
                const abortRequest = new Promise((_, reject) => {
                    abortHandler = () => {
                        const aborted = new Error('FETCH_ABORTED:' + cleanName);
                        aborted.name = 'AbortError';
                        reject(aborted);
                    };
                    signal.addEventListener('abort', abortHandler, { once: true });
                });
                data = await Promise.race([sharedRequest, abortRequest]);
            } else {
                data = await sharedRequest;
            }
            if (signal && signal.aborted) {
                const aborted = new Error('FETCH_ABORTED:' + cleanName);
                aborted.name = 'AbortError';
                throw aborted;
            }
            if (onProgress) onProgress(1, 1, 1);
            return data;
        } catch (error) {
            if ((signal && signal.aborted) || error?.name === 'AbortError') throw error;
            // Keep the legacy alternate-path/retry fallback when the shared root fails.
        } finally {
            if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
        }
    }
    const candidates = [
        cleanName,
        './' + cleanName,
        '/' + cleanName
    ];

    if (window.location && window.location.pathname) {
        const dir = window.location.pathname.substring(0, window.location.pathname.lastIndexOf('/') + 1);
        if (dir) candidates.push(dir + cleanName);
    }
    if (window.location && window.location.origin && window.location.origin !== 'null') {
        candidates.push(window.location.origin + '/' + cleanName);
    }

    const uniqueCandidates = Array.from(new Set(candidates));
    const cacheBuster = '?v=' + Date.now();

    for (let attempt = 0; attempt < 3; attempt++) {
        if (signal && signal.aborted) {
            const aborted = new Error('FETCH_ABORTED:' + cleanName);
            aborted.name = 'AbortError';
            throw aborted;
        }
        for (const url of uniqueCandidates) {
            try {
                const response = await fetch(url + cacheBuster, signal ? { signal:signal } : undefined);
                if (!response.ok) continue;
                if (!response.body || typeof response.body.getReader !== 'function' ||
                    typeof TextDecoder === 'undefined') {
                    const parser = window.OmegaSharedJsonAssetLoader;
                    const data = parser && typeof parser.parseResponse === 'function'
                        ? await parser.parseResponse(response, filename)
                        : await response.json();
                    if (onProgress) onProgress(1, 1, 1);
                    return data;
                }

                const total = Number(response.headers && response.headers.get('content-length')) || 0;
                const reader = response.body.getReader();
                const chunks = [];
                let received = 0;
                let completed = false;
                let lastProgressUpdate = 0;
                const reportProgress = function (progress, currentBytes, totalBytes, force) {
                    if (!onProgress) return;
                    const now = Date.now();
                    if (!force && now - lastProgressUpdate < 100) return;
                    lastProgressUpdate = now;
                    onProgress(progress, currentBytes, totalBytes);
                };
                try {
                    reportProgress(total > 0 ? 0 : null, 0, total, true);
                    while (!completed) {
                        if (signal && signal.aborted) {
                            try { await reader.cancel(); } catch (_) {}
                            const aborted = new Error('FETCH_ABORTED:' + cleanName);
                            aborted.name = 'AbortError';
                            throw aborted;
                        }
                        const part = await reader.read();
                        completed = part.done === true;
                        if (completed) break;
                        if (part.value) {
                            chunks.push(part.value);
                            received += part.value.byteLength;
                            reportProgress(total > 0 ? Math.min(1, received / total) : null, received, total, false);
                        }
                    }
                } catch (readError) {
                    try { await reader.cancel(); } catch (_) {}
                    throw readError;
                }

                const bytes = new Uint8Array(received);
                let offset = 0;
                chunks.forEach(function (chunk) {
                    bytes.set(chunk, offset);
                    offset += chunk.byteLength;
                });
                const parser = window.OmegaSharedJsonAssetLoader;
                const data = parser && typeof parser.parseJsonBuffer === 'function'
                    ? await parser.parseJsonBuffer(bytes.buffer, filename)
                    : JSON.parse(new TextDecoder('utf-8').decode(bytes));
                reportProgress(1, received, total || received, true);
                return data;
            } catch (e) {
                if ((signal && signal.aborted) || (e && e.name === 'AbortError')) throw e;
                // Silently try next path or retry attempt.
            }
        }
        if (attempt < 2) await new Promise(r => setTimeout(r, 150));
    }

    console.warn('[ResilientFetch] Could not fetch "' + filename + '" after retries.');
    return null;
};
