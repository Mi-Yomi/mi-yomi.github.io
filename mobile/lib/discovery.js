// Shared with the web client. Keep this module independent of React Native.
const moods = {
    fun: { movie: '35,10751', tv: '35', label: 'Весело', emoji: '😂' },
    scary: { movie: '27,53', tv: '9648&with_keywords=315058|6152', label: 'Страшно', emoji: '😱' },
    sad: { movie: '18,10749', tv: '18&without_genres=35', label: 'Грустно', emoji: '😢' },
    tense: { movie: '28,53,80', tv: '10759,80', label: 'Напряжённо', emoji: '😤' },
    romantic: { movie: '10749,35', tv: '18&with_keywords=9840', label: 'Романтика', emoji: '❤️' },
    epic: { movie: '12,14,878', tv: '10759,10765', label: 'Эпик', emoji: '🔥' },
};

const runtime = {
    short: '&with_runtime.gte=1&with_runtime.lte=90',
    medium: '&with_runtime.gte=90&with_runtime.lte=120',
    long: '&with_runtime.gte=120',
};

export function moodPath(mood, type, duration) {
    const filter = moods[mood][type];
    const length = type === 'movie' ? runtime[duration] || '' : '';
    return `/discover/${type}?with_genres=${filter}&sort_by=vote_average.desc&vote_count.gte=200${length}`;
}

export { moods };

const titleKey = row => (row.media_type || 'movie') + ':' + (row.item_id ?? row.id);

// Keep the three-feed budget, with room for both long-term taste and recent viewing.
export async function recommendations(history, api, favorites = [], library = [], older = []) {
    const known = new Set([...favorites, ...history, ...older, ...library.filter(r => r.status !== 'planned')].map(titleKey));
    const dropped = new Set(library.filter(r => r.status === 'dropped').map(titleKey));
    const eligible = row => /^\d+$/.test(row.item_id) && ['movie', 'tv'].includes(row.media_type || 'movie') && !dropped.has(titleKey(row));
    const liked = favorites.filter(eligible);
    const watched = [...history, ...library.filter(r => r.status === 'completed')].filter(eligible);
    // Rotate older favorites without fetching every film on sign-in.
    const revisit = liked.length > 2 ? liked[1 + Math.floor(Date.now() / 86400000) % (liked.length - 1)] : null;
    const pool = [liked[0], watched[0], revisit, ...liked.slice(1), ...watched.slice(1)].filter(Boolean);
    const seeds = [...new Map(pool.map(r => [titleKey(r), r])).values()].slice(0, 3);
    const film = pool.find(r => r.media_type !== 'tv');
    if (film && seeds.every(r => r.media_type === 'tv')) seeds[seeds.length - 1] = film;

    const favoriteKeys = new Set(liked.map(titleKey));
    const genres = new Map();
    for (const rows of [liked, watched]) {
        rows.forEach((row, i) => {
            const weight = (rows === liked ? 2 : 1) / (1 + i / 10);
            if (!Array.isArray(row.genre_ids)) return;
            for (const genre of row.genre_ids) genres.set(genre, (genres.get(genre) || 0) + weight);
        });
    }
    const strongest = Math.max(1, ...genres.values());
    const pages = await Promise.allSettled(seeds.map(row =>
        api('/' + (row.media_type || 'movie') + '/' + row.item_id + '/recommendations')));
    const ranked = new Map();
    pages.forEach((page, i) => {
        if (!Array.isArray(page.value?.results)) return;
        const seed = seeds[i];
        const weight = (favoriteKeys.has(titleKey(seed)) ? 1.3 : 1) / (1 + i * .05);
        const seen = new Set();
        for (const [index, result] of page.value.results.entries()) {
            if (!result?.id || result.adult) continue;
            const item = { ...result, media_type: result.media_type || seed.media_type || 'movie' };
            const key = titleKey(item);
            if (known.has(key) || seen.has(key)) continue;
            seen.add(key);
            // Independent matches add up. A duplicate in one response gets no extra vote.
            const affinity = Math.max(0, ...(item.genre_ids || []).map(id => genres.get(id) || 0)) / strongest;
            const score = weight * (1 + .45 * affinity) / (1 + .22 * index);
            ranked.set(key, { item, score: (ranked.get(key)?.score || 0) + score });
        }
    });
    // Leave room for distinct films in the first row, keeping sequels further down.
    const first = [], rest = [], titles = new Set();
    for (const { item } of [...ranked.values()].sort((a, b) => b.score - a.score)) {
        const title = (item.title || item.name || '').split(':')[0].replace(/\s+\d+$/, '').trim().toLowerCase();
        if (first.length < 6 && (!title || !titles.has(title))) {
            first.push(item);
            titles.add(title);
        } else rest.push(item);
    }
    return [...first, ...rest].slice(0, 20);
}

// TMDB discover results omit media_type. A missing date can't distinguish
// a series from a movie, and both catalogs can contain the same numeric ID.
export function animeSlides(series = [], movies = []) {
    const slides = [];
    for (const [items, type] of [[series, 'tv'], [movies, 'movie']]) {
        for (const item of items) {
            if (item?.backdrop_path) slides.push({ ...item, media_type: type });
            if (slides.length === 5) return slides;
        }
    }
    return slides;
}
