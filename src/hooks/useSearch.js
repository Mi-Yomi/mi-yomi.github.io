import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api/tmdb.js';

const HISTORY_KEY = 'hades_search_history';
const TV_GENRES = { 12: 10759, 28: 10759, 14: 10765, 878: 10765, 10752: 10768 };

function readHistory(key) {
    if (!key) return [];
    try {
        const saved = JSON.parse(localStorage.getItem(key) || '[]');
        return saved.filter(value => typeof value === 'string' && value.trim()).slice(0, 8);
    } catch { return []; }
}

function genreId(type, id) {
    return type === 'tv' ? TV_GENRES[id] || id : id;
}

function discoverPath(type, { genre, from, to, rating, sort }) {
    const date = type === 'tv' ? 'first_air_date' : 'primary_release_date';
    const params = new URLSearchParams({ sort_by: (sort === 'date' ? date : sort || 'popularity') + '.desc' });
    if (genre) params.set('with_genres', genreId(type, genre));
    if (from) params.set(date + '.gte', from + '-01-01');
    if (to) params.set(date + '.lte', to + '-12-31');
    if (rating) {
        params.set('vote_average.gte', rating);
        params.set('vote_count.gte', 50);
    }
    return '/discover/' + type + '?' + params;
}

// TMDB's text search has no genre or rating parameters. Refine its matches locally.
function refine(items, type, { genre, from, to, rating, sort }) {
    if (!items) return items;
    const date = item => item.release_date || item.first_air_date || '';
    const matches = items.filter(item => {
        const year = Number(date(item).slice(0, 4));
        return (!genre || item.genre_ids?.includes(Number(genreId(type, genre))))
            && (!from || year >= from) && (!to || (year && year <= to))
            && (!rating || item.vote_average >= Number(rating));
    });
    if (sort === 'date') return matches.sort((a, b) => date(b).localeCompare(date(a)));
    return matches.sort((a, b) => (b[sort] || 0) - (a[sort] || 0));
}

export default function useSearch(userId) {
    const historyKey = userId ? HISTORY_KEY + '_' + userId : null;
    const [searchOpen, changeOpen] = useState(false);
    const [query, changeQuery] = useState('');
    const [searchFilters, setSearchFilters] = useState(null);
    const [searchFilterType, setSearchFilterType] = useState('all');
    const [history, setHistory] = useState(() => ({ key: historyKey, terms: readHistory(historyKey) }));
    const searchHistory = history.terms;
    useEffect(() => {
        changeOpen(false);
        changeQuery('');
        setHistory({ key: historyKey, terms: readHistory(historyKey) });
    }, [historyKey]);
    const [data, setData] = useState(null);
    const [retry, setRetry] = useState(0);
    const term = query.trim();
    const discover = term ? null : searchFilters;

    const setQuery = useCallback(value => {
        changeQuery(value);
        if (!value.trim()) {
            setSearchFilters(null);
            setSearchFilterType('all');
        }
    }, []);

    const setSearchOpen = useCallback(open => {
        changeOpen(open);
        if (!open) setQuery('');
    }, [setQuery]);

    useEffect(() => {
        if (!searchOpen || !historyKey || history.key !== historyKey) return;
        try {
            if (searchHistory.length) localStorage.setItem(historyKey, JSON.stringify(searchHistory));
            else localStorage.removeItem(historyKey);
        } catch { /* History is still available in memory. */ }
    }, [searchHistory, searchOpen, historyKey, history.key]);

    useEffect(() => {
        setData(null);
        if (!searchOpen || (!discover && term.length < 2)) return;

        let active = true;
        const load = async type => {
            const path = discover ? discoverPath(type, discover) : '/search/' + type + '?query=' + encodeURIComponent(term);
            const response = await api(path).catch(() => null);
            const items = Array.isArray(response?.results) ? response.results.filter(Boolean).map(item => ({ ...item, media_type: type })) : null;
            if (active) setData(prev => ({ ...prev, [type]: items }));
            return items;
        };
        const timer = setTimeout(async () => {
            const [movie, tv] = await Promise.all([load('movie'), load('tv')]);
            if (!active) return;
            if (term && (movie?.length || tv?.length)) {
                setHistory(previous => previous.terms[0] === term ? previous
                    : { ...previous, terms: [term, ...previous.terms.filter(value => value !== term)].slice(0, 8) });
            }
        }, term ? 210 : 0);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [searchOpen, term, discover, retry]);

    const searchResults = useMemo(() => {
        if (!term || !data || !searchFilters) return data;
        return Object.fromEntries(Object.entries(data).map(([type, items]) => [type, refine(items, type, searchFilters)]));
    }, [data, term, searchFilters]);

    return {
        searchOpen, setSearchOpen, query, setQuery,
        searchFilterType, setSearchFilterType, searchFilters, setSearchFilters,
        searchHistory, clearSearchHistory: () => setHistory({ key: historyKey, terms: [] }),
        searchResults, retrySearch: () => setRetry(value => value + 1),
    };
}
