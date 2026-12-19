import { BASE, TMDB_KEY, COLLAPS_API, COLLAPS_TOKEN } from './config';

const apiCache = new Map();
const inflight = new Map();

async function getJson(url, ms) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ms);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

export async function api(path, ttl = 300000) {
    const cached = apiCache.get(path);
    if (cached && Date.now() - cached.ts < ttl) return cached.data;
    if (!inflight.has(path)) {
        const sep = path.includes('?') ? '&' : '?';
        const request = getJson(`${BASE}${path}${sep}api_key=${TMDB_KEY}&language=ru-RU`, 10000)
            .then(data => {
                if (data) {
                    apiCache.delete(path);
                    apiCache.set(path, { data, ts: Date.now() });
                    if (apiCache.size > 100) apiCache.delete(apiCache.keys().next().value);
                }
                return data;
            })
            .finally(() => inflight.delete(path));
        inflight.set(path, request);
    }
    return cached?.data || inflight.get(path);
}

export const searchCollaps = async (imdbId) => {
    if (!COLLAPS_TOKEN || !/^\d+$/.test(imdbId)) return null;
    const data = await getJson(`${COLLAPS_API}/list?token=${COLLAPS_TOKEN}&imdb_id=${imdbId}`, 5000);
    return data?.results?.[0] || null;
};
