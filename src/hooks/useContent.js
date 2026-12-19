import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api/tmdb.js';
import { NSFW_KEYWORDS } from '../lib/config.js';
import { supabase } from '../lib/api/supabase.js';
import { GENRE_NAMES, MOOD_MAP } from '../lib/utils.js';
import { getStoredProgress, savedTitle } from '../lib/utils.js';

export default function useContent(user, showToast, tab) {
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
    const [reviewPosters, setReviewPosters] = useState({});
    const [watchlistRows, setWatchlist] = useState([]);
    const watchlist = useMemo(() => watchlistRows.filter(row => row.user_id === user?.id), [watchlistRows, user]);

    // Total row counts for the profile stats. The lists above are capped at 30 for
    // display/pagination, so their `.length` can't be used as the real total — these
    // come from Supabase `{ count: 'exact' }` and are kept in sync on add/remove.
    const [favCount, setFavCount] = useState(0);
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
            favorites: [favorites, setFavorites, setFavCount],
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
        const { data, error, count } = await supabase.from('favorites').select('*', { count: 'exact' }).eq('user_id', userId).order('created_at', { ascending: false }).limit(30);
        if (error) console.error('Favorites load error:', error.message);
        if (data) setFavorites(data);
        if (typeof count === 'number') setFavCount(count);
    }, []);

    const clearHistory = async () => {
        if (!user || !confirm('Очистить историю просмотров?')) return;
        const { error } = await supabase.from('history').delete().eq('user_id', user.id);
        if (error) return showToast('Не удалось очистить историю');
        setHistory([]);
        setHistCount(0);
        setForYou([]);
        showToast('История очищена');
    };

    const loadHistory = useCallback(async (userId) => {
        let result = await supabase.from('history').select('*', { count: 'exact' }).eq('user_id', userId).order('watched_at', { ascending: false }).limit(30);
        if (result.error) result = await supabase.from('history').select('*', { count: 'exact' }).eq('user_id', userId).limit(30);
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
            vote_average: item.vote_average, release_date: item.release_date || item.first_air_date,
        };
        try {
            if (!(import.meta.env.DEV && import.meta.env.VITE_DEV_BYPASS === 'on')) {
                const query = supabase.from(table);
                const { error } = existing
                    ? await query.delete().eq('user_id', user.id).eq('item_id', row.item_id).eq('media_type', type)
                    : await query.insert(row);
                if (error) throw error;
            }
            setItems(prev => existing ? prev.filter(i => i !== existing) : [row, ...prev]);
            if (favorite) setFavCount(c => Math.max(0, c + (existing ? -1 : 1)));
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
        if (!user || !item) return;
        const itemId = String(item.id);
        const coreItem = {
            user_id: user.id, item_id: itemId, media_type: type || 'movie',
            title: item.title || item.name || 'Unknown', poster_path: item.poster_path || null,
            watched_at: new Date().toISOString(),
        };
        try {
            await supabase.from('history').delete().eq('user_id', user.id).eq('item_id', itemId);
            const { error } = await supabase.from('history').insert(coreItem);
            if (error) console.warn('History insert error:', error.message);
            // History dedupes by item, so the real total can change in either direction —
            // re-read the exact count (head:true fetches no rows) to stay accurate.
            const { count } = await supabase.from('history').select('*', { count: 'exact', head: true }).eq('user_id', user.id);
            if (typeof count === 'number') setHistCount(count);
        } catch (e) { console.error('History save exception:', e); }
        const localItem = {
            ...coreItem,
            backdrop_path: item.backdrop_path || null,
            vote_average: item.vote_average || 0,
            release_date: item.release_date || item.first_air_date || null,
            last_season: season, last_episode: episode,
            last_source: playerSource || null,
            progress: (() => { const p = getStoredProgress(item.id); return p && p.duration > 0 ? Math.min(95, Math.round((p.time / p.duration) * 100)) : 5; })(),
        };
        setHistory(prev => [localItem, ...prev.filter(h => h.item_id !== itemId)]);
    }, [user]);

    const addReview = useCallback(async (media, reviewText, reviewRating, userProfile, movieComments, setMovieComments) => {
        if (!user || !media || !reviewText.trim()) return;
        const ratingValue = Math.max(1, Math.min(10, Math.round(Number(reviewRating) || 0)));
        const newReview = {
            user_id: user.id, movie_id: String(media.id), media_type: media.media_type,
            title: media.title || media.name, content: reviewText, rating: ratingValue,
            created_at: new Date().toISOString(),
        };
        const { data, error } = await supabase.from('reviews').insert(newReview).select().single();
        if (error) {
            console.error('Review insert error:', error);
            const isRatingCheck = String(error.message || '').includes('reviews_rating_check') || error.code === '23514';
            if (isRatingCheck) {
                alert('Не удалось сохранить отзыв: проверьте CHECK constraint на reviews.rating в Supabase (должен быть 1-10).');
                return false;
            }
            alert('Не удалось сохранить отзыв: ' + (error.message || 'Ошибка'));
            return false;
        }
        const savedReview = data || newReview;
        setReviews(prev => [savedReview, ...prev]);
        setRevCount(c => c + 1);
        if (setMovieComments) setMovieComments(prev => [{ ...savedReview, profiles: userProfile }, ...prev]);
        tg?.HapticFeedback?.notificationOccurred?.('success');
        showToast('Отзыв опубликован!');
        return true;
    }, [user, showToast, tg]);

    const updateReview = useCallback(async (reviewId, content, rating) => {
        if (!user || !content.trim()) return false;
        const ratingValue = Math.max(1, Math.min(10, Math.round(Number(rating) || 0)));
        const { error } = await supabase.from('reviews')
            .update({ content, rating: ratingValue })
            .eq('id', reviewId).eq('user_id', user.id);
        if (error) {
            console.error('Review update error:', error);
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
        setReviews(prev => prev.filter(r => r.id !== reviewId));
        setRevCount(c => Math.max(0, c - 1));
        const { error } = await supabase.from('reviews').delete().eq('id', reviewId).eq('user_id', user.id);
        if (error) console.warn('Review delete failed:', error.message);
        tg?.HapticFeedback?.notificationOccurred?.('success');
        showToast('Отзыв удалён');
        return true;
    }, [user, showToast, tg]);

    // For You recommendations based on history
    const loadForYou = useCallback(async () => {
        if (history.length === 0) return;
        const recentIds = history.slice(0, 5);
        const allRecs = [];
        await Promise.all(recentIds.map(async (h) => {
            const type = h.media_type || 'movie';
            const data = await api(`/${type}/${h.item_id}/recommendations`);
            if (data?.results) allRecs.push(...data.results);
        }));
        const unique = allRecs.filter((v, i, a) => a.findIndex(t => t.id === v.id) === i).slice(0, 20);
        setForYou(unique);
    }, [history]);

    // Mood quiz
    const fetchMoodResults = useCallback(async (moodMood, moodType, moodDuration, setMoodResults, setMoodLoading, setMoodStep) => {
        setMoodLoading(true);
        const genreStr = MOOD_MAP[moodMood]?.genres || '28';
        const type = moodType === 'tv' ? 'tv' : 'movie';
        let url = `/discover/${type}?with_genres=${genreStr}&sort_by=vote_average.desc&vote_count.gte=200`;
        if (moodDuration === 'short' && type === 'movie') url += '&with_runtime.lte=90';
        else if (moodDuration === 'medium' && type === 'movie') url += '&with_runtime.gte=90&with_runtime.lte=120';
        else if (moodDuration === 'long' && type === 'movie') url += '&with_runtime.gte=120';
        const data = await api(url);
        setMoodResults((data?.results || []).slice(0, 6));
        setMoodLoading(false);
        setMoodStep(3);
    }, []);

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
            const p = getStoredProgress(itemId);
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
    }, [history, reviews, favorites, histCount]);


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
        forYou, setForYou,
        dataLoading: !catalogStatus[tab] || catalogStatus[tab] === 'loading',
        catalogError: catalogStatus[tab] === 'error', retryCatalog,
        favorites, setFavorites,
        history, clearHistory,
        reviews, setReviews,
        reviewPosters, setReviewPosters,
        watchlist, setWatchlist,
        favCount, histCount, revCount,
        loadFavorites, loadHistory, loadReviews, loadWatchlist,
        loadMore, loadingMore,
        toggleFavorite, toggleWatchlist,
        addToHistory, addReview, updateReview, deleteReview,
        loadForYou, fetchMoodResults,
        sortItems, calcStats,
        createGenreFilter,
    };
}
