import { BASE, BACKDROP, TMDB_KEY, COLLAPS_API, COLLAPS_TOKEN, ALLOHA_TOKEN } from '../config.js';

const apiCache = new Map();
const inflight = new Map();
const CATALOG_TTL = 900000; // 15 min for catalog data
const DEFAULT_TTL = 300000; // 5 min default

// Only public home rows may outlive the page. Search terms, account data and
// request URLs never go into this cache.
const homePaths = new Set(['/trending/all/week', '/movie/popular', '/movie/top_rated', '/movie/upcoming?region=RU']);
function readHome(path) {
    if (!homePaths.has(path)) return;
    try {
        const cached = JSON.parse(localStorage.getItem('hades:home:ru:' + path) || 'null');
        const age = Date.now() - cached?.ts;
        if (age >= 0 && age < CATALOG_TTL && Array.isArray(cached.data?.results) && cached.data.results.length) return cached;
    } catch { /* Use the network when storage is unavailable. */ }
}

export function warmHome() {
    if (navigator.connection?.saveData) return;
    api('/trending/all/week').then(data => {
        const path = data?.results?.[0]?.backdrop_path;
        if (!path) return;
        const cover = new Image();
        cover.fetchPriority = 'high';
        cover.src = BACKDROP + path;
    });
}


/**
 * Stale-while-revalidate TMDB API wrapper.
 * Returns cached data instantly (even if stale), refreshes in background.
 * Deduplicates concurrent requests to the same path.
 *
 * @param {string} path - TMDB API path (e.g. /movie/popular)
 * @param {number} [ttl] - Cache TTL in ms (default 15min for catalog, 5min for details)
 * @returns {Promise<Object|null>}
 */
export const api = async (path, ttl) => {
    const effectiveTtl = ttl ?? (path.startsWith('/trending') || path.startsWith('/movie/popular') || path.startsWith('/movie/top_rated') || path.startsWith('/tv/') || path.startsWith('/discover/') || path.startsWith('/movie/upcoming') ? CATALOG_TTL : DEFAULT_TTL);

    const cached = apiCache.get(path) || readHome(path);
    const isFresh = cached && Date.now() - cached.ts < effectiveTtl;

    if (isFresh) return cached.data;

    if (cached) {
        fetchAndCache(path);
        return cached.data;
    }

    return fetchAndCache(path);
};

async function fetchAndCache(path) {
    if (inflight.has(path)) return inflight.get(path);

    const promise = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
            const sep = path.includes('?') ? '&' : '?';
            const res = await fetch(`${BASE}${path}${sep}api_key=${TMDB_KEY}&language=ru-RU`, { signal: controller.signal });
            if (!res.ok) throw new Error(`TMDB ${res.status}`);
            const data = await res.json();
            const entry = { data, ts: Date.now() };
            if (apiCache.size >= 100) apiCache.delete(apiCache.keys().next().value);
            apiCache.set(path, entry);
            if (homePaths.has(path) && data?.results?.length) {
                try { localStorage.setItem('hades:home:ru:' + path, JSON.stringify(entry)); }
                catch { /* The in-memory cache still works. */ }
            }
            return data;
        } catch (err) {
            console.warn('TMDB API error:', err.message);
            return apiCache.get(path)?.data || null;
        } finally {
            clearTimeout(timeout);
            inflight.delete(path);
        }
    })();

    inflight.set(path, promise);
    return promise;
}

/**
 * YouTube trailers/teasers for a title, best first: russian before english,
 * trailers before teasers, official before fan uploads.
 */
export const rankVideos = data => {
    const score = (v) => (v.iso_639_1 === 'ru' ? 0 : 4) + (v.type === 'Trailer' ? 0 : 2) + (v.official ? 0 : 1);
    return (data?.results || [])
        .filter((v) => v.site === 'YouTube' && v.key && (v.type === 'Trailer' || v.type === 'Teaser'))
        .sort((a, b) => score(a) - score(b))
        .slice(0, 6);
};

/** @param {number} tmdbId @param {string} type @returns {Promise<string|null>} */
export const getImdbId = async (tmdbId, type) => {
    try {
        const data = await api(`/${type}/${tmdbId}/external_ids`);
        return data?.imdb_id?.replace('tt', '') || null;
    } catch { return null; }
};

// Bound external provider lookups, including response-body reads. Navigating
// to another title cancels the old request without affecting the new one.
async function providerJson(url, signal) {
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, 5000);
    signal?.addEventListener('abort', stop, { once: true });
    try {
        const res = await fetch(url, { signal: controller.signal });
        return res.ok ? await res.json() : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
    }
}

export async function searchCollaps(imdbId, signal) {
    const data = await providerJson(`${COLLAPS_API}/list?token=${COLLAPS_TOKEN}&imdb_id=${encodeURIComponent(imdbId)}`, signal);
    return data?.results?.[0] || null;
}

export async function searchAlloha(kpId, signal) {
    const data = await providerJson(`https://api.alloha.tv/?token=${ALLOHA_TOKEN}&kp=${encodeURIComponent(kpId)}`, signal);
    return data?.status === 'success' ? data.data : null;
}

export async function getMalId(title, signal) {
    if (!title) return null;
    const data = await providerJson(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(title)}&limit=1`, signal);
    return data?.data?.[0]?.mal_id || null;
}

/** @param {Object} item @returns {boolean} */
export const isAnime = (item) => {
    const countries = item.origin_country || item.production_countries?.map(c => c.iso_3166_1) || [];
    return countries.includes('JP');
};
