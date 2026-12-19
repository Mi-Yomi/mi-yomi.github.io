import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getImdbId, getMalId, rankVideos, isAnime, searchAlloha, searchCollaps } from '../lib/api/tmdb.js';
import { supabase } from '../lib/api/supabase.js';

export default function useDetails() {
    const [media, setMedia] = useState(null);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [collapsData, setCollapsData] = useState(null);
    const [allohaData, setAllohaData] = useState(null);
    const [animeData, setAnimeData] = useState(null);
    const [isAnimeContent, setIsAnimeContent] = useState(false);
    const [sourceLoading, setSourceLoading] = useState(false);
    const [movieComments, setMovieComments] = useState([]);
    const [seasonsData, setSeasonsData] = useState([]);
    const [overviewExpanded, setOverviewExpanded] = useState(false);
    const [recommendations, setRecommendations] = useState([]);
    const [videos, setVideos] = useState([]);

    // Review modal state
    const [reviewOpen, setReviewOpen] = useState(false);
    const [reviewRating, setReviewRating] = useState(7);
    const [reviewText, setReviewText] = useState('');
    const [reviewEditing, setReviewEditing] = useState(null); // review row being edited (null = new)

    const [detailsError, setDetailsError] = useState(false);
    const [commentsStatus, setCommentsStatus] = useState('idle');
    const request = useRef(null);
    const opener = useRef(null);
    useEffect(() => () => request.current?.abort(), []);

    const loadMovieComments = useCallback(async (id, type, signal) => {
        setCommentsStatus('loading');
        const { data, error } = await supabase.from('reviews')
            .select('*, profiles(id, username, tag, has_avatar), review_comments(count)')
            .eq('movie_id', String(id)).eq('media_type', type)
            .order('created_at', { ascending: false });
        if (signal.aborted) return;
        setCommentsStatus(error ? 'error' : 'ready');
        // Keep any new review saved while the initial read was in flight.
        if (data) setMovieComments(current => [...current.filter(r => !data.some(d => d.id === r.id)), ...data]);
    }, []);

    const loadSources = useCallback(async (data, type, signal) => {
        const anime = isAnime(data);
        setIsAnimeContent(anime);
        if (anime) {
            const title = data.original_name || data.original_title || data.name || data.title;
            getMalId(title, signal).then(malId => {
                if (malId && !signal.aborted) setAnimeData({ myAnimeListId: malId });
            });
        }
        const imdb = (data.external_ids?.imdb_id || data.imdb_id)?.replace(/^tt/, '');
        const id = imdb || (data.external_ids ? null : await getImdbId(data.id, type));
        if (signal.aborted) return;
        const collaps = id ? await searchCollaps(id, signal) : null;
        if (signal.aborted) return;
        setCollapsData(collaps);
        if (collaps?.kinopoisk_id) {
            const alloha = await searchAlloha(collaps.kinopoisk_id, signal);
            if (signal.aborted) return;
            setAllohaData(alloha);
        }
        setSourceLoading(false);
    }, []);

    const openDetails = useCallback(async (item, type = 'movie', opts = {}) => {
        const id = item?.id;
        if (!/^\d+$/.test(String(id)) || !['tv', 'movie'].includes(type)) return;
        if (!request.current || request.current.signal.aborted) opener.current = document.activeElement;
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        const state = { hadesDetails: true, did: id, dtype: type };
        if (!opts.skipPush) window.history.pushState(state, '', `#${type}/${id}`);
        else if (!window.history.state?.hadesDetails) window.history.replaceState({ ...state, deepLink: true }, '');

        // Display the actual selection immediately. A deep link may only have an ID.
        const preview = item.title || item.name ? { ...item, id: Number(id), media_type: type } : null;
        setMedia(preview);
        setDetailsOpen(true);
        setDetailsError(false);
        setCollapsData(null);
        setAllohaData(null);
        setAnimeData(null);
        setIsAnimeContent(false);
        setSourceLoading(true);
        setMovieComments([]);
        setSeasonsData([]);
        setOverviewExpanded(false);
        setRecommendations([]);
        setVideos([]);
        setReviewOpen(false);
        setReviewEditing(null);
        setReviewText('');
        setReviewRating(7);
        loadMovieComments(id, type, signal);

        const path = `/${type}/${id}?append_to_response=credits,external_ids,videos,recommendations&include_video_language=ru,en`;
        const data = await api(path);
        if (signal.aborted) return;
        if (String(data?.id) !== String(id) || !(data?.title || data?.name)) {
            setDetailsError(true);
            setSourceLoading(false);
            return;
        }
        const { credits, external_ids, recommendations, videos, seasons, ...info } = data;
        setMedia({ ...info, media_type: type, credits, external_ids,
            last_season: item.last_season, last_episode: item.last_episode });
        if (type === 'tv' && Array.isArray(seasons)) {
            setSeasonsData(seasons.filter(s => s.season_number > 0));
        }
        setRecommendations((recommendations?.results || []).slice(0, 12));
        setVideos(rankVideos(videos));
        loadSources({ ...info, external_ids }, type, signal);
    }, [loadSources, loadMovieComments]);

    const retryDetails = () => {
        const state = window.history.state;
        if (state?.hadesDetails) openDetails(media || { id: state.did }, state.dtype, { skipPush: true });
    };
    const retryComments = () => {
        if (media && request.current) loadMovieComments(media.id, media.media_type, request.current.signal);
    };

    // Pure cleanup — called by the popstate handler when we leave a details entry.
    // Does NOT touch history (the browser already moved us back).
    const closeDetails = useCallback(() => {
        request.current?.abort();
        const previous = opener.current;
        requestAnimationFrame(() => { if (previous?.isConnected) previous.focus?.({ preventScroll: true }); });
        setDetailsError(false);
        setSourceLoading(false);
        setDetailsOpen(false);
        setMedia(null);
        setCollapsData(null);
        setAllohaData(null);
        setMovieComments([]);
        setSeasonsData([]);
        setVideos([]);
        setReviewOpen(false);
        setReviewEditing(null);
        setReviewText('');
        setReviewRating(7);
    }, []);

    // What the in-app back button / ESC / edge-swipe call: step back in history
    // (which fires popstate -> closeDetails). Falls back to a direct close if for
    // some reason we aren't sitting on a details history entry.
    const goBackFromDetails = useCallback(() => {
        if (window.history.state?.hadesDetails && !window.history.state.deepLink) {
            window.history.back();
        } else {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
            closeDetails();
        }
    }, [closeDetails]);

    return {
        media, setMedia,
        detailsOpen, setDetailsOpen,
        collapsData, setCollapsData,
        allohaData, setAllohaData,
        animeData, setAnimeData,
        isAnimeContent, setIsAnimeContent,
        sourceLoading, setSourceLoading,
        movieComments, setMovieComments,
        seasonsData, setSeasonsData,
        overviewExpanded, setOverviewExpanded,
        recommendations, setRecommendations,
        videos,
        reviewOpen, setReviewOpen,
        reviewRating, setReviewRating,
        reviewText, setReviewText,
        reviewEditing, setReviewEditing,
        detailsError, retryDetails, commentsStatus, retryComments,
        openDetails, closeDetails, goBackFromDetails,
        getDetailsSignal: () => request.current?.signal,
    };
}
