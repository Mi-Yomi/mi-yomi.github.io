import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api/tmdb.js';
import { NSFW_KEYWORDS } from '../lib/config.js';
import { supabase } from '../lib/api/supabase.js';
import { recommendations } from '../../mobile/lib/discovery.js';
import { GENRE_NAMES, getStoredProgress, savedTitle } from '../lib/utils.js';

const empty = [];
const genresOf = item => item.genre_ids || item.genres?.map(g => g.id);

export default function useContent(user, showToast, tab, library = empty) {
    const tg = window.Telegram?.WebApp;

    // Media catalog
    const [trending, setTrending] = useState([]);
    const [popular, setPopular] = useState([]);
    const [topRated, setTopRated] = useState([]);
    const [tvPopular, setTvPopular] = useState([]);
    const [tvTrending, setTvTrending] = useState([]);
    const [tvTop, setTvTop] = useState([]);
    const [tvOnAir, setTvOnAir] = useState([]);
    const [animeMovies, setAnimeMovies] = useState([]);
    const [animeSeries, setAnimeSeries] = useState([]);
    const [upcoming, setUpcoming] = useState([]);
    const [forYou, setForYou] = useState([]);
    const [catalogStatus, setCatalogStatus] = useState({});
    const [retry, setRetry] = useState(0);

    // User library
    const [favorites, setFavorites] = useState([]);
    const [history, setHistory] = useState([]);
    const [reviews, setReviews] = useState([]);
    const [watchlistRows, setWatchlist] = useState([]);
    const watchlist = useMemo(() => watchlistRows.filter(row => row.user_id === user?.id), [watchlistRows, user]);

    // History and reviews are paged. The heart needs the full set of favorites
    // even when only the first 30 cards are displayed on the profile.
    const favCount = favorites.length;
    const [histCount, setHistCount] = useState(0);
    const [revCount, setRevCount] = useState(0);

    // Public lists can load alongside the profile. Only request the visible tab.
    useEffect(() => {
        if (!user || !['home', 'tv', 'anime'].includes(tab)) return;
        let active = true;
        const status = value => setCatalogStatus(prev => ({ ...prev, [tab]: value }));
        const load = async (path, setItems) => {
            const data = await api(path);
            if (!active) return;
            if (data?.results?.length) setItems(data.results);
            return !!data?.results?.length;
        };
        const animeQuery = 'with_genres=16&with_original_language=ja&sort_by=popularity.desc&without_keywords=' + NSFW_KEYWORDS + '&vote_count.gte=30';
        let lists;
        if (tab === 'home') {
            lists = [
                load('/trending/all/week', setTrending),
                load('/movie/popular', setPopular),
                load('/movie/top_rated', setTopRated),
                load('/movie/upcoming?region=RU', items => {
                    const future = items.filter(m => new Date(m.release_date) > new Date())
                        .sort((a, b) => new Date(a.release_date) - new Date(b.release_date));
                    setUpcoming(future.slice(0, 15));
                }),
            ];
        } else if (tab === 'tv') {
            lists = [
                load('/trending/tv/week', setTvTrending),
                load('/tv/popular', setTvPopular),
                load('/tv/top_rated', setTvTop),
                load('/tv/on_the_air', setTvOnAir),
            ];
        } else {
            lists = [
                load('/discover/tv?' + animeQuery, setAnimeSeries),
                load('/discover/movie?' + animeQuery, setAnimeMovies),
            ];
        }
        Promise.all(lists).then(results => {
            if (active) status(results.some(Boolean) ? 'ready' : 'error');
        });
        return () => { active = false; };
    }, [user, tab, retry]);

    const retryCatalog = () => {
        setCatalogStatus(prev => ({ ...prev, [tab]: 'loading' }));
        setRetry(n => n + 1);
    };

    const [loadingMore, setLoadingMore] = useState(false);
    const loadMore = async table => {
        if (!user || loadingMore) return;
        const [items, setItems, setCount] = {
            history: [history, setHistory, setHistCount],
            reviews: [reviews, setReviews, setRevCount],
        }[table];
        setLoadingMore(true);
        try {
            const { data, error, count } = await supabase.from(table).select('*', { count: 'exact' })
                .eq('user_id', user.id).order(table === 'history' ? 'watched_at' : 'created_at', { ascending: false })
                .range(items.length, items.length + 29);
            if (error) return showToast('Не удалось загрузить записи. Попробуйте ещё раз.');
            if (typeof count === 'number') setCount(count);
            setItems(prev => {
                const ids = new Set(prev.map(item => item.id));
                return [...prev, ...data.filter(item => !ids.has(item.id))];
            });
        } finally { setLoadingMore(false); }
    };

    const loadFavorites = useCallback(async (userId) => {
        const { data, error } = await supabase.from('favorites').select('*').eq('user_id', userId).order('created_at', { ascending: false });
        if (error) console.error('Favorites load error:', error.message);
        if (data) setFavorites(data);
    }, []);

    const historyRequest = useRef(0);
    const clearHistory = async () => {
        if (!user || !confirm('Очистить историю просмотров?')) return;
        const { error } = await supabase.from('history').delete().eq('user_id', user.id);
        if (error) return showToast('Не удалось очистить историю');
        historyRequest.current++;
        setHistory([]);
        setHistCount(0);
        setForYou([]);
        showToast('История очищена');
    };

    const loadHistory = useCallback(async (userId) => {
        const request = ++historyRequest.current;
        let result = await supabase.from('history').select('*', { count: 'exact' }).eq('user_id', userId).order('watched_at', { ascending: false }).limit(30);
        if (result.error) result = await supabase.from('history').select('*', { count: 'exact' }).eq('user_id', userId).limit(30);
        if (request !== historyRequest.current) return;
        if (result.error) console.error('History load error:', result.error.message);
        if (result.data) setHistory(result.data);
        if (typeof result.count === 'number') setHistCount(result.count);
    }, []);

    const loadReviews = useCallback(async (userId) => {
        const { data, error, count } = await supabase.from('reviews').select('*', { count: 'exact' }).eq('user_id', userId).order('created_at', { ascending: false }).limit(30);
        if (error) console.error('Reviews load error:', error.message);
        if (data) setReviews(data);
        if (typeof count === 'number') setRevCount(count);
    }, []);

    const loadWatchlist = useCallback(async (userId) => {
        const { data } = await supabase.from('watchlist').select('*').eq('user_id', userId)
            .order('created_at', { ascending: false }).catch(() => ({}));
        if (data) setWatchlist(data);
        else showToast('Не удалось загрузить закладки');
    }, [showToast]);

    const pending = useRef(new Set());
    const toggleSaved = useCallback(async (table, item, type = 'movie') => {
        if (!user) return false;
        const key = [user.id, table, type, item.id].join(':');
        if (pending.current.has(key)) return false;
        pending.current.add(key);
        const favorite = table === 'favorites';
        const existing = savedTitle(favorite ? favorites : watchlist, item, type);
        const setItems = favorite ? setFavorites : setWatchlist;
        const row = {
            user_id: user.id, item_id: String(item.id), media_type: type, title: item.title || item.name,
            poster_path: item.poster_path, backdrop_path: item.backdrop_path,
            genre_ids: genresOf(item),
            vote_average: item.vote_average, release_date: item.release_date || item.first_air_date,
        };
        try {
            if (!(import.meta.env.DEV && import.meta.env.VITE_DEV_BYPASS === 'on')) {
                const query = supabase.from(table);
                const { error } = existing
                    ? await query.delete().eq('user_id', user.id).eq('item_id', row.item_id).eq('media_type', type)
                    : await query.upsert(row, { onConflict: 'user_id,item_id,media_type' });
                if (error) throw error;
            }
            setItems(prev => {
                const rest = prev.filter(i => String(i.item_id) !== row.item_id || (i.media_type || 'movie') !== type);
                return existing ? rest : [row, ...rest];
            });
            tg?.HapticFeedback?.impactOccurred?.('light');
            showToast(favorite
                ? (existing ? 'Убрано из избранного' : 'Добавлено в избранное')
                : (existing ? 'Убрано из списка' : 'Добавлено в мой список'));
            return true;
        } catch {
            showToast('Не удалось изменить список');
            return false;
        } finally {
            pending.current.delete(key);
        }
    }, [user, favorites, watchlist, showToast, tg]);

    const toggleFavorite = useCallback((item, type) => toggleSaved('favorites', item, type), [toggleSaved]);
    const toggleWatchlist = useCallback((item, type) => toggleSaved('watchlist', item, type), [toggleSaved]);

    const addToHistory = useCallback(async (item, type, season = null, episode = null, playerSource = '') => {
        if (!user || !item?.id) return false;
        const key = String(item.id);
        const kind = type || 'movie';
        const previous = getStoredProgress(key, user.id, kind);
        const sameEpisode = kind !== 'tv' || (previous?.season === season && previous?.episode === episode);
        const row = {
            user_id: user.id, item_id: key, media_type: kind,
            title: item.title || item.name || 'Без названия',
            poster_path: item.poster_path || null,
            backdrop_path: item.backdrop_path || null,
            vote_average: item.vote_average || 0,
            release_date: item.release_date || item.first_air_date || null,
            genre_ids: genresOf(item),
            watched_at: new Date().toISOString(),
            last_season: season, last_episode: episode, last_source: playerSource || null,
            progress: sameEpisode && previous?.duration > 0 ? Math.min(100, Math.round(previous.time / previous.duration * 100)) : 0,
        };
        const { data, error } = await supabase.from('history')
            .upsert(row, { onConflict: 'user_id,item_id,media_type' }).select().single();
        if (error || !data?.id) {
            showToast('Не удалось сохранить просмотр');
            return false;
        }
        historyRequest.current++;
        setHistory(prev => [data, ...prev.filter(h => String(h.item_id) !== key || h.media_type !== kind)]);
        const { count } = await supabase.from('history').select('id', { count: 'exact', head: true }).eq('user_id', user.id);
        if (typeof count === 'number') setHistCount(count);
        return true;
    }, [user, showToast]);

    const addReview = useCallback(async (media, reviewText, reviewRating) => {
        if (!user || !media || !reviewText.trim()) return;
        const ratingValue = Math.max(1, Math.min(10, Math.round(Number(reviewRating) || 0)));
        const newReview = {
            user_id: user.id, movie_id: String(media.id), media_type: media.media_type,
            title: media.title || media.name, content: reviewText, rating: ratingValue,
            poster_path: media.poster_path, release_date: media.release_date || media.first_air_date,
            created_at: new Date().toISOString(),
        };
        const { data, error } = await supabase.from('reviews').insert(newReview).select().single();
        if (error || !data?.id) {
            showToast('Не удалось отправить отзыв. Текст остался в форме');
            return false;
        }
        setReviews(prev => [data, ...prev.filter(r => r.id !== data.id)]);
        setRevCount(c => c + 1);
        tg?.HapticFeedback?.notificationOccurred?.('success');
        showToast('Отзыв опубликован!');
        return data;
    }, [user, showToast, tg]);

    const updateReview = useCallback(async (reviewId, content, rating) => {
        if (!user || !content.trim()) return false;
        const ratingValue = Math.max(1, Math.min(10, Math.round(Number(rating) || 0)));
        const { error, count } = await supabase.from('reviews')
            .update({ content, rating: ratingValue })
            .eq('id', reviewId).eq('user_id', user.id);
        if (error || count === 0) {
            showToast('Не удалось сохранить изменения');
            return false;
        }
        setReviews(prev => prev.map(r => (r.id === reviewId ? { ...r, content, rating: ratingValue } : r)));
        tg?.HapticFeedback?.notificationOccurred?.('success');
        showToast('Отзыв обновлён');
        return true;
    }, [user, showToast, tg]);

    const deleteReview = useCallback(async (reviewId) => {
        if (!user) return false;
        const { error } = await supabase.from('reviews').delete().eq('id', reviewId).eq('user_id', user.id);
        if (error) {
            showToast('Не удалось удалить отзыв');
            return false;
        }
        setReviews(prev => prev.filter(r => r.id !== reviewId));
        setRevCount(c => Math.max(0, c - 1));
        tg?.HapticFeedback?.notificationOccurred?.('success');
        showToast('Отзыв удалён');
        return true;
    }, [user, showToast, tg]);

    // The API can put legacy rows without watched_at ahead of the most recent page.
    // Fetch only keys for exclusion unless those rows displaced actual viewings.
    const legacyDates = history.some(row => !row.watched_at);
    const [olderRows, setOlderRows] = useState(empty);
    const moreHistory = histCount > history.length;
    const olderHistory = moreHistory ? olderRows : empty;
    useEffect(() => {
        if (!user || !moreHistory) { setOlderRows(empty); return; }
        let active = true;
        const columns = legacyDates
            ? 'item_id,media_type,title,poster_path,backdrop_path,watched_at,created_at,last_source,last_season,last_episode,progress,genre_ids'
            : 'item_id,media_type';
        supabase.from('history').select(columns).eq('user_id', user.id)
            .order('watched_at', { ascending: false }).range(history.length, histCount - 1)
            .then(({ data }) => { if (active) setOlderRows(data ?? null); })
            .catch(() => { if (active) setOlderRows(null); });
        return () => { active = false; };
    }, [user, moreHistory, histCount, history, legacyDates]);

    const viewingHistory = useMemo(() => {
        if (!legacyDates) return history;
        const rows = [...history, ...(olderHistory || empty)];
        const date = row => Date.parse(row.watched_at || row.created_at) || 0;
        return rows.sort((a, b) => date(b) - date(a));
    }, [history, legacyDates, olderHistory]);

    useEffect(() => {
        if (!viewingHistory.length && !favorites.length && !library.some(r => r.status === 'completed')) { setForYou([]); return; }
        if (tab !== 'home') return;
        let cancelled = false;
        recommendations(viewingHistory, api, favorites, library, olderHistory || empty)
            .then(items => { if (!cancelled) setForYou(items); });
        return () => { cancelled = true; };
    }, [viewingHistory, favorites, library, olderHistory, tab]);

    // Sort items helper
    const sortItems = useCallback((items, sort) => {
        const arr = [...items];
        if (sort === 'date') return arr;
        if (sort === 'rating') return arr.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
        if (sort === 'title') return arr.sort((a, b) => (a.title || a.name || '').localeCompare(b.title || b.name || ''));
        return arr;
    }, []);

    // Stats
    const calcStats = useMemo(() => {
        const movieCount = history.filter(h => h.media_type === 'movie').length;
        const tvCount = history.filter(h => h.media_type === 'tv').length;
        const animeCount = history.filter(h => {
            if (h.media_type === 'anime') return true;
            const countries = h.origin_country || [];
            if (countries.includes('JP')) return true;
            if (h.genre_ids?.includes(16)) return true;
            return false;
        }).length;
        // `total` is the real watched count (for the headline tile); `sampleTotal` is
        // how many of those rows are actually loaded here (≤30) and is the right
        // denominator for the movie/tv/anime ratio so the percentages still add up.
        const sampleTotal = history.length;
        const total = Math.max(histCount || 0, sampleTotal);
        const avgRating = reviews.length > 0 ? (reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviews.length).toFixed(1) : '—';
        let totalWatchMinutes = 0;
        history.forEach(h => {
            const itemId = h.item_id || h.id;
            const p = getStoredProgress(itemId, user?.id, h.media_type);
            if (p?.time) totalWatchMinutes += p.time / 60;
        });
        const totalWatchHours = Math.round(totalWatchMinutes / 60);
        const now = new Date();
        const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(now); d.setDate(d.getDate() - 29 + i); return d.toISOString().split('T')[0]; });
        const activityMap = {};
        history.forEach(h => { const wd = h.watched_at || h.created_at; if (wd) { const day = wd.split('T')[0]; activityMap[day] = (activityMap[day] || 0) + 1; } });
        const activityCells = days.map(d => ({ date: d, count: activityMap[d] || 0 }));
        const genreCounts = {};
        [...favorites, ...history].forEach(item => { if (item.genre_ids) item.genre_ids.forEach(g => { genreCounts[g] = (genreCounts[g] || 0) + 1; }); });
        const topGenres = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, count]) => ({ id, name: GENRE_NAMES[id] || `#${id}`, count }));
        const maxGenreCount = topGenres[0]?.count || 1;
        return { movieCount, tvCount, animeCount, total, sampleTotal, avgRating, totalWatchHours, activityCells, topGenres, maxGenreCount };
    }, [history, reviews, favorites, histCount, user?.id]);


    // Memoized genre filters
    const createGenreFilter = useCallback((items, genre, genreMap = null) => {
        if (genre === 'all') return items;
        if (genreMap) return items.filter(i => i.genre_ids?.includes(genreMap[genre]));
        return items.filter(i => i.genre_ids?.includes(Number(genre)));
    }, []);

    return {
        trending, setTrending,
        popular, setPopular,
        topRated, setTopRated,
        tvPopular, setTvPopular,
        tvTrending, setTvTrending,
        tvTop, setTvTop,
        tvOnAir, setTvOnAir,
        animeMovies, setAnimeMovies,
        animeSeries, setAnimeSeries,
        upcoming, setUpcoming,
        forYou,
        dataLoading: !catalogStatus[tab] || catalogStatus[tab] === 'loading',
        catalogError: catalogStatus[tab] === 'error', retryCatalog,
        favorites, setFavorites,
        history, viewingHistory, olderHistory, clearHistory,
        reviews, setReviews,
        watchlist, setWatchlist,
        favCount, histCount, revCount,
        loadFavorites, loadHistory, loadReviews, loadWatchlist,
        loadMore, loadingMore,
        toggleFavorite, toggleWatchlist,
        addToHistory, addReview, updateReview, deleteReview,
        sortItems, calcStats,
        createGenreFilter,
    };
}
