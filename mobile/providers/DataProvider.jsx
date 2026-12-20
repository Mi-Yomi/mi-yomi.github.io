import { Alert } from 'react-native';
import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { api } from '../lib/tmdb';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthProvider';
import { LIBRARY_STATUSES } from '../lib/libraryStatuses';
import { recommendations } from '../lib/discovery';
import { sameTitle } from '../lib/utils';

const DataContext = createContext(null);

export function DataProvider({ children }) {
    const { user: account, userApproved } = useAuth();
    const user = userApproved ? account : null;
    const [trending, setTrending] = useState([]);
    const [popular, setPopular] = useState([]);
    const [topRated, setTopRated] = useState([]);
    const [tvPopular, setTvPopular] = useState([]);
    const [tvTop, setTvTop] = useState([]);
    const [tvOnAir, setTvOnAir] = useState([]);
    const [animeMovies, setAnimeMovies] = useState([]);
    const [animeSeries, setAnimeSeries] = useState([]);
    const [upcoming, setUpcoming] = useState([]);
    const [forYou, setForYou] = useState([]);
    const [favorites, setFavorites] = useState([]);
    const [history, setHistory] = useState([]);
    const [watchlist, setWatchlist] = useState([]);
    const [reviews, setReviews] = useState([]);
    const [rows, setLibrary] = useState([]);
    const library = useMemo(() => rows.filter(row => row.user_id === user?.id), [rows, user?.id]);
    const [curatedLists, setCuratedLists] = useState([]);
    const [dataLoading, setDataLoading] = useState(true);

    const loadCatalog = useCallback(async () => {
        setDataLoading(true);
        const [t, p, tvp] = await Promise.all([api('/trending/all/week'), api('/movie/popular'), api('/tv/popular')]);
        if (t) setTrending(t.results || []);
        if (p) setPopular(p.results || []);
        if (tvp) setTvPopular(tvp.results || []);
        setDataLoading(false);
        const [tr, tvt, tva, am, as2, up] = await Promise.all([
            api('/movie/top_rated'), api('/tv/top_rated'), api('/tv/on_the_air'),
            api('/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc'),
            api('/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc'),
            api('/movie/upcoming?region=RU'),
        ]);
        if (tr) setTopRated(tr.results || []);
        if (tvt) setTvTop(tvt.results || []);
        if (tva) setTvOnAir(tva.results || []);
        if (am) setAnimeMovies(am.results || []);
        if (as2) setAnimeSeries(as2.results || []);
        if (up) {
            const future = (up.results || []).filter(m => m.release_date && new Date(m.release_date) > new Date()).sort((a, b) => new Date(a.release_date) - new Date(b.release_date));
            setUpcoming(future.slice(0, 15));
        }
    }, []);

    const loadCuratedLists = useCallback(async () => {
        const { data } = await supabase.from('curated_lists').select('*').order('created_at', { ascending: false });
        if (data) setCuratedLists(data);
    }, []);

    const loadUserData = useCallback(async (userId) => {
        const [fav, hist, wl, lib, rev] = await Promise.all([
            supabase.from('favorites').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
            supabase.from('history').select('*').eq('user_id', userId).order('watched_at', { ascending: false }).limit(30),
            supabase.from('watchlist').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
            supabase.from('user_library').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
            supabase.from('reviews').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(30),
        ]);
        if (fav.data) setFavorites(fav.data);
        if (hist.data) setHistory(hist.data);
        if (wl.data) setWatchlist(wl.data);
        if (lib.data) setLibrary(lib.data);
        if (rev.data) setReviews(rev.data);
    }, []);

    useEffect(() => {
        if (!history.length && !favorites.length && !library.some(r => r.status === 'completed')) { setForYou([]); return; }
        let cancelled = false;
        recommendations(history, api, favorites, library).then(items => { if (!cancelled) setForYou(items); });
        return () => { cancelled = true; };
    }, [history, favorites, library]);

    useEffect(() => {
        if (!user) return;
        loadCatalog();
        loadCuratedLists();
    }, [user, loadCatalog, loadCuratedLists]);

    useEffect(() => {
        if (user) loadUserData(user.id);
    }, [user, loadUserData]);

    const pending = useRef(new Set());
    const toggleSaved = useCallback(async (table, item, type = 'movie') => {
        if (!user || !item?.id) return false;
        const key = [table, type, item.id].join(':');
        if (pending.current.has(key)) return false;
        pending.current.add(key);
        try {
            const [rows, setRows] = table === 'favorites' ? [favorites, setFavorites] : [watchlist, setWatchlist];
            const remove = rows.some(x => sameTitle(x, item.id, type));
            const row = {
                user_id: user.id, item_id: String(item.id), media_type: type,
                title: item.title || item.name, poster_path: item.poster_path, backdrop_path: item.backdrop_path,
                vote_average: item.vote_average, release_date: item.release_date || item.first_air_date,
            };
            const query = supabase.from(table);
            const { error } = remove
                ? await query.delete().eq('user_id', user.id).eq('item_id', row.item_id).eq('media_type', type)
                : await query.upsert(row, { onConflict: 'user_id,item_id,media_type' });
            if (error) {
                Alert.alert('Не удалось изменить список', 'Попробуйте ещё раз.');
                return false;
            }
            setRows(prev => {
                const rest = prev.filter(x => !sameTitle(x, item.id, type));
                return remove ? rest : [row, ...rest];
            });
            return true;
        } finally { pending.current.delete(key); }
    }, [user, favorites, watchlist]);
    const toggleFavorite = useCallback((item, type) => toggleSaved('favorites', item, type), [toggleSaved]);
    const toggleWatchlist = useCallback((item, type) => toggleSaved('watchlist', item, type), [toggleSaved]);

    const addToHistory = useCallback(async (item, type = 'movie', season = null, episode = null) => {
        if (!user || !item?.id) return false;
        const row = {
            user_id: user.id, item_id: String(item.id), media_type: type,
            title: item.title || item.name || 'Без названия', poster_path: item.poster_path || null,
            watched_at: new Date().toISOString(), last_season: season, last_episode: episode,
            backdrop_path: item.backdrop_path, vote_average: item.vote_average || 0,
            release_date: item.release_date || item.first_air_date,
        };
        const { error } = await supabase.from('history').upsert(row, { onConflict: 'user_id,item_id,media_type' });
        if (error) {
            Alert.alert('Не удалось обновить историю');
            return false;
        }
        setHistory(prev => [row, ...prev.filter(h => !sameTitle(h, item.id, type))].slice(0, 50));
        return true;
    }, [user]);

    const clearHistory = useCallback(() => {
        if (!user) return;
        Alert.alert('Очистить историю просмотров?', 'Это действие нельзя отменить.', [
            { text: 'Отмена', style: 'cancel' },
            { text: 'Очистить', style: 'destructive', onPress: async () => {
                const { error } = await supabase.from('history').delete().eq('user_id', user.id);
                if (error) return Alert.alert('Не удалось очистить историю', 'Попробуйте ещё раз.');
                setHistory([]);
                setForYou([]);
            } },
        ]);
    }, [user]);

    const getItemStatus = useCallback((itemId, type = 'movie') =>
        library.find(l => sameTitle(l, itemId, type))?.status || null,
    [library]);

    const setItemStatus = useCallback(async (item, type = 'movie', status) => {
        if (!user) return false;
        const itemId = String(item.id);
        const remove = getItemStatus(itemId, type) === status;
        const row = {
            user_id: user.id, item_id: itemId, media_type: type, status,
            title: item.title || item.name, poster_path: item.poster_path,
            vote_average: item.vote_average || 0, updated_at: new Date().toISOString(),
        };
        const query = supabase.from('user_library');
        const { error } = remove
            ? await query.delete().eq('user_id', user.id).eq('item_id', itemId).eq('media_type', type)
            : await query.upsert(row, { onConflict: 'user_id,item_id,media_type' });
        if (error) {
            Alert.alert('Не удалось изменить статус', 'Попробуйте ещё раз.');
            return false;
        }
        setLibrary(prev => {
            const rest = prev.filter(l => !sameTitle(l, itemId, type));
            return remove ? rest : [row, ...rest];
        });
        return true;
    }, [user, getItemStatus]);


    const sortItems = useCallback((items, sort) => {
        const arr = [...(items || [])];
        if (sort === 'date') return arr;
        if (sort === 'rating') return arr.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0));
        if (sort === 'title') return arr.sort((a, b) => (a.title || a.name || '').localeCompare(b.title || b.name || ''));
        return arr;
    }, []);

    const libraryByStatus = useMemo(() => {
        const map = {};
        LIBRARY_STATUSES.forEach(s => { map[s.id] = []; });
        library.forEach(item => {
            if (map[item.status]) map[item.status].push(item);
            else map.planned.push(item);
        });
        return map;
    }, [library]);

    const libraryCounts = useMemo(() => {
        const counts = {};
        LIBRARY_STATUSES.forEach(s => { counts[s.id] = 0; });
        library.forEach(item => {
            if (counts[item.status] !== undefined) counts[item.status]++;
            else counts.planned++;
        });
        return counts;
    }, [library]);

    const value = useMemo(() => ({
        trending, popular, topRated, tvPopular, tvTop, tvOnAir, animeMovies, animeSeries, upcoming, forYou,
        favorites, history, watchlist, reviews, library, curatedLists, dataLoading,
        clearHistory, toggleFavorite, toggleWatchlist, setItemStatus, getItemStatus, addToHistory,
        loadCatalog, loadUserData, loadCuratedLists,
        sortItems, libraryByStatus, libraryCounts,
    }), [trending, popular, topRated, tvPopular, tvTop, tvOnAir, animeMovies, animeSeries, upcoming, forYou, favorites, history, watchlist, reviews, library, curatedLists, dataLoading, clearHistory, toggleFavorite, toggleWatchlist, setItemStatus, getItemStatus, addToHistory, sortItems, libraryByStatus, libraryCounts, loadCatalog, loadUserData, loadCuratedLists]);

    return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
    const ctx = useContext(DataContext);
    if (!ctx) throw new Error('useData must be inside DataProvider');
    return ctx;
}
