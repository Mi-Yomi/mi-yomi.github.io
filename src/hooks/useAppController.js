import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { IMG, BACKDROP } from '../lib/config.js';
import { I } from '../lib/icons.jsx';
import { supabase, isTemporarySession } from '../lib/api/supabase.js';
import { FALLBACK_SOURCES, isRuSource } from '../lib/playerSources.js';
import { getStoredProgress, formatWatchTime, pluralize, ratingColor, HOME_GENRES, TV_GENRES, ANIME_GENRES, ANIME_GENRE_MAP } from '../lib/utils.js';
import useUI from './useUI.js';
import useContent from './useContent.js';
import useDetails from './useDetails.js';
import usePlayer from './usePlayer.js';
import useSearch from './useSearch.js';
import useSocial from './useSocial.js';
import useAdmin from './useAdmin.js';
import useLibrary from './useLibrary.js';
import useManga from './useManga.js';

/**
 * Thin orchestrator that composes domain hooks and handles cross-cutting concerns.
 * Components should migrate to useApp() context hook for narrower subscriptions.
 */
export default function useAppController(auth, tab, setTab) {
    const ui = useUI(tab, setTab);
    const content = useContent(auth.userApproved ? auth.user : null, ui.showToast, ui.tab);
    const details = useDetails();
    const player = usePlayer(auth.userApproved ? auth.user : null, details.media, ui.showToast, auth.userApproved, details.isAnimeContent, details.animeData, content.addToHistory);
    const search = useSearch(auth.user?.id);
    const social = useSocial(auth.userApproved ? auth.user : null, ui.showToast);
    const admin = useAdmin(auth.user, auth.isAdmin, ui.showToast);
    const lib = useLibrary(auth.user, ui.showToast);
    const manga = useManga(ui.showToast, auth.userApproved ? auth.userProfile : null);
    const [statusPickerItem, setStatusPickerItem] = useState(null);

    const goTab = id => {
        search.setSearchOpen(false);
        social.setViewingFriend(null);
        ui.setTab(id);
        auth.tg?.HapticFeedback?.impactOccurred?.('light');
    };

    const { contentRef } = ui;
    useEffect(() => {
        if (search.searchOpen) {
            window.scrollTo(0, 0);
            contentRef.current?.scrollTo(0, 0);
        }
    }, [search.searchOpen, contentRef]);

    // Only sync private lists once approval has been confirmed.
    const { loadFavorites, loadHistory, loadReviews, loadWatchlist } = content;
    const { loadFriends, loadNotifications, loadCollections } = social;
    const { loadLibrary } = lib;
    const { loadCuratedLists } = admin;
    const { showToast } = ui;
    useEffect(() => {
        if (!auth.user || !auth.userApproved) return;
        if (isTemporarySession()) showToast('Хранилище недоступно. После обновления войдите снова.');
        const userId = auth.user.id;
        Promise.all([
            loadFavorites(userId), loadHistory(userId), loadFriends(userId), loadLibrary(userId),
            loadReviews(userId), loadWatchlist(userId), loadCuratedLists(), loadNotifications(),
            loadCollections(),
        ]).catch(e => console.warn('[HADES] Sync failed:', e.message));
    }, [auth.user, auth.userApproved, showToast, loadFavorites, loadHistory, loadFriends, loadLibrary,
        loadReviews, loadWatchlist, loadCuratedLists, loadNotifications, loadCollections]);

    // Deep link on first load (e.g. opened/refreshed on #movie/123 or, while
    // reading manga, #manga/{dir}/{volume}/{number} — restores the reader so a
    // reload doesn't dump the user back onto the home tab).
    useEffect(() => {
        if (!auth.userApproved) return;
        const parts = window.location.hash.substring(1).split('/');
        if (parts[0] === 'manga') {
            ui.setTab('manga');
            manga.restoreManga();
            return;
        }
        const [type, id] = parts;
        if (['movie', 'tv'].includes(type) && /^\d+$/.test(id)) details.openDetails({ id }, type, { skipPush: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const { openDetails, closeDetails, goBackFromDetails, detailsOpen, media } = details;
    const { searchOpen, setSearchOpen } = search;
    const { setAddToCollectionItem } = social;
    const { restoreManga } = manga;

    // Back / forward (browser button, Android hardware back, iOS edge-swipe) — close
    // details or switch to the title in the restored history entry.
    useLayoutEffect(() => {
        if (!auth.userApproved) return;
        const onPop = () => {
            // Dialogs belong to the title that opened them, even across Back/Forward.
            setStatusPickerItem(null);
            setAddToCollectionItem(null);
            restoreManga();
            const st = window.history.state;
            const inDetails = !!(st && st.hadesDetails);
            if (!inDetails) {
                if (detailsOpen) closeDetails();
            } else if (!detailsOpen || String(media?.id) !== String(st.did) || media?.media_type !== st.dtype) {
                openDetails({ id: st.did }, st.dtype, { skipPush: true });
            }
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [auth.userApproved, detailsOpen, media, openDetails, closeDetails, setAddToCollectionItem, restoreManga]);

    const { mangaTitle, mangaReaderOpen, closeManga, closeReader } = manga;
    // Handle the first keystroke on the visible layer, even before passive effects run.
    useLayoutEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
            if (mangaReaderOpen) { closeReader(); return; }
            if (mangaTitle) { closeManga(); return; }
            if (detailsOpen) { goBackFromDetails(); return; }
            if (searchOpen) { setSearchOpen(false); return; }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [searchOpen, setSearchOpen, detailsOpen, goBackFromDetails, mangaTitle, mangaReaderOpen, closeManga, closeReader]);

    // Review wrapper — bridges ReviewModal (no-args) with content.addReview /
    // content.updateReview (edit mode when details.reviewEditing is set).
    const addReview = useCallback(async () => {
        if (!details.media || !details.reviewText.trim()) return;
        const signal = details.getDetailsSignal();
        let ok;
        if (details.reviewEditing) {
            const ratingValue = Math.max(1, Math.min(10, Math.round(Number(details.reviewRating) || 0)));
            ok = await content.updateReview(details.reviewEditing.id, details.reviewText, ratingValue);
            if (ok && !signal?.aborted) {
                details.setMovieComments(prev => prev.map(c => (c.id === details.reviewEditing.id
                    ? { ...c, content: details.reviewText, rating: ratingValue }
                    : c)));
            }
        } else {
            const review = await content.addReview(details.media, details.reviewText, details.reviewRating);
            if (review && !signal?.aborted) {
                details.setMovieComments(prev => [{ ...review, profiles: auth.userProfile }, ...prev.filter(r => r.id !== review.id)]);
                ok = true;
            }
        }
        if (ok && !signal?.aborted) {
            details.setReviewOpen(false);
            details.setReviewText('');
            details.setReviewRating(7);
            details.setReviewEditing(null);
        }
        return ok;
    }, [details, content, auth.userProfile]);

    // Random movie
    const openRandomMovie = useCallback(() => {
        const pool = [...content.popular, ...content.topRated, ...content.trending].filter(m => m.poster_path);
        if (pool.length === 0) return;
        ui.setRandomSpinning(true);
        auth.tg?.HapticFeedback?.impactOccurred?.('medium');
        setTimeout(() => {
            const item = pool[Math.floor(Math.random() * pool.length)];
            details.openDetails(item, item.media_type || 'movie');
            ui.setRandomSpinning(false);
        }, 500);
    }, [content.popular, content.topRated, content.trending, details, ui, auth.tg]);

    // Profile completion
    const profileCompletion = useMemo(() => {
        let score = 0;
        if (auth.userProfile?.username) score += 20;
        if (auth.userProfile?.avatar_url || auth.deferredImages.includes('avatar_url')) score += 25;
        if (auth.userProfile?.cover_url || auth.deferredImages.includes('cover_url')) score += 15;
        if (content.favorites.length > 0) score += 15;
        if (content.reviews.length > 0) score += 15;
        if (social.friends.length > 0) score += 10;
        return Math.min(100, score);
    }, [auth.userProfile, auth.deferredImages, content.favorites, content.reviews, social.friends]);

    const { createGenreFilter } = content;
    const filteredPopular = useMemo(() => createGenreFilter(content.popular, ui.homeGenre), [content.popular, ui.homeGenre, createGenreFilter]);
    const filteredTopRated = useMemo(() => createGenreFilter(content.topRated, ui.homeGenre), [content.topRated, ui.homeGenre, createGenreFilter]);
    const filteredTvOnAir = useMemo(() => createGenreFilter(content.tvOnAir, ui.tvGenre), [content.tvOnAir, ui.tvGenre, createGenreFilter]);
    const filteredTvPopular = useMemo(() => createGenreFilter(content.tvPopular, ui.tvGenre), [content.tvPopular, ui.tvGenre, createGenreFilter]);
    const filteredTvTop = useMemo(() => createGenreFilter(content.tvTop, ui.tvGenre), [content.tvTop, ui.tvGenre, createGenreFilter]);
    const filteredAnimeSeries = useMemo(() => createGenreFilter(content.animeSeries, ui.animeGenre, ANIME_GENRE_MAP), [content.animeSeries, ui.animeGenre, createGenreFilter]);
    const filteredAnimeMovies = useMemo(() => createGenreFilter(content.animeMovies, ui.animeGenre, ANIME_GENRE_MAP), [content.animeMovies, ui.animeGenre, createGenreFilter]);

    const readProgress = useCallback((itemId, type) => getStoredProgress(itemId, auth.user?.id, type), [auth.user?.id]);

    // Compose the full app object (backward compat)
    return {
        supabase, I, IMG, BACKDROP, FALLBACK_SOURCES,
        getStoredProgress: readProgress, formatWatchTime, pluralize, ratingColor,
        HOME_GENRES, TV_GENRES, ANIME_GENRES,
        isRuSource,
        ...auth,
        ...ui,
        ...content,
        ...details,
        ...player,
        ...search,
        ...social,
        ...admin,
        ...lib,
        ...manga,
        statusPickerItem, setStatusPickerItem,
        goTab,
        addReview,
        openRandomMovie,
        profileCompletion,
        filteredPopular, filteredTopRated,
        filteredTvOnAir, filteredTvPopular, filteredTvTop,
        filteredAnimeSeries, filteredAnimeMovies,
        filterTv: (items) => createGenreFilter(items, ui.tvGenre),
        filterAnime: (items) => createGenreFilter(items, ui.animeGenre, ANIME_GENRE_MAP),
        filterByGenre: (items) => createGenreFilter(items, ui.homeGenre),
    };
}
