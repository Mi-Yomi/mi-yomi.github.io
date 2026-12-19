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

// Interleave recommendations from the three latest distinct titles. TMDB ids
// are only unique within a media type.
export async function recommendations(history, api) {
    const seen = new Set();
    const requests = [];
    for (const row of history) {
        const type = row.media_type || 'movie';
        const key = type + ':' + row.item_id;
        if (!row.item_id || seen.has(key) || !['movie', 'tv'].includes(type)) continue;
        seen.add(key);
        if (requests.length < 3) {
            requests.push(api(`/${type}/${row.item_id}/recommendations`).then(data =>
                (data?.results || []).map(item => ({ ...item, media_type: item.media_type || type }))));
        }
    }
    const pages = await Promise.all(requests);
    const selected = [];
    for (let index = 0; index < 20; index++) {
        for (const page of pages) {
            const item = page[index];
            if (!item?.id) continue;
            const key = item.media_type + ':' + item.id;
            if (seen.has(key)) continue;
            seen.add(key);
            selected.push(item);
            if (selected.length === 20) return selected;
        }
    }
    return selected;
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
