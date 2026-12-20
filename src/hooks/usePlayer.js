import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../lib/api/tmdb.js';
import { supabase } from '../lib/api/supabase.js';
import { FALLBACK_SOURCES, isRuSource } from '../lib/playerSources.js';
import { getStoredProgress, progressKey } from '../lib/utils.js';

function playerPosition(data) {
    const action = data.event || data.key || data.type;
    const payload = data.data;
    let value;
    if (action === 'infoDelivery') value = data.info;
    else if (['player', 'player:currentTime'].includes(action)) value = payload;
    else if (['time', 'timeupdate', 'progress', 'kodik_timeupdate', 'kodik_player_time_update'].includes(action)
        || (data.type === 'PLAYER_EVENT' && payload?.event === 'timeupdate')) {
        value = payload && typeof payload === 'object' ? payload : data;
    }
    if (!value) return null;
    const time = Number(typeof value === 'object'
        ? value.currentTime ?? value.time ?? value.value ?? value.current ?? value.seconds ?? value.second ?? value.data
        : value);
    const duration = Number(value.duration ?? value.total ?? data.duration);
    return Number.isFinite(time) ? { time, duration: Number.isFinite(duration) ? duration : 0 } : null;
}



export default function usePlayer(user, media, showToast, userApproved, isAnimeContent, animeData, addToHistory, loadHistory) {
    const tg = window.Telegram?.WebApp;
    const [playerUrl, setPlayerUrl] = useState('');
    const [currentSeason, setCurrentSeason] = useState(1);
    const [currentEpisode, setCurrentEpisode] = useState(1);
    const [playerSource, setPlayerSource] = useState('');
    const [playerLoaded, setPlayerLoaded] = useState(false);
    const [playerError, setPlayerError] = useState(false);
    const playerTimerRef = useRef(null);

    // Skip intro/outro
    const [skipSegments, setSkipSegments] = useState([]);
    const [activeSkip, setActiveSkip] = useState(null);
    const [autoSkip, setAutoSkip] = useState(() => { try { return localStorage.getItem('hades_auto_skip') === 'true'; } catch { return false; } });
    const playerCurrentTimeRef = useRef(0);
    const skipDismissedRef = useRef(new Set());

    // Watch progress
    const lastProgressSaveRef = useRef(0);
    const rutubePlaying = useRef(false);
    const durationHint = useRef(0);

    // Remote positions must refresh the home row even if history has not changed.
    const [progressVersion, setProgressVersion] = useState(0);
    const lastProgressHydrateRef = useRef(0);
    useEffect(() => {
        if (!user?.id) return undefined;
        let cancelled = false;
        const hydrate = () => {
            lastProgressHydrateRef.current = Date.now();
            supabase.from('watch_progress')
                .select('item_id, media_type, current_time, duration, updated_at, season, episode')
                .eq('user_id', user.id)
                .then(({ data }) => {
                    if (cancelled || !data?.length) return;
                    let changed = 0;
                    for (const row of data) {
                        const ts = Date.parse(row.updated_at) || 0;
                        if (!row.current_time || row.current_time < 5) continue;
                        const kind = row.media_type || 'movie';
                        const local = getStoredProgress(row.item_id, user.id, kind);
                        if ((local?.ts || 0) >= ts) continue;
                        try {
                            localStorage.setItem(progressKey(row.item_id, user.id, kind), JSON.stringify({
                                time: row.current_time, duration: row.duration || 0, ts, season: row.season, episode: row.episode,
                            }));
                            changed++;
                        } catch { /* quota */ }
                    }
                    if (changed) setProgressVersion((v) => v + 1);
                }).catch(e => console.warn('Progress refresh failed:', e.message));
        };
        hydrate();
        // Re-hydrate when the tab regains focus after a while (PC tab left open
        // while the user watched on the phone).
        const onVis = () => {
            if (document.visibilityState === 'visible' && Date.now() - lastProgressHydrateRef.current > 30000) {
                hydrate();
                loadHistory(user.id);
            }
        };
        document.addEventListener('visibilitychange', onVis);
        return () => { cancelled = true; document.removeEventListener('visibilitychange', onVis); };
    }, [user, loadHistory]);

    const skipGeneration = useRef(0);
    const loadSkipData = useCallback(async (mediaItem, type, season, episode) => {
        const version = ++skipGeneration.current;
        setSkipSegments([]);
        setActiveSkip(null);
        skipDismissedRef.current = new Set();
        if (!mediaItem) return;
        const segments = [];
        try {
            if (isAnimeContent && animeData?.myAnimeListId) {
                const ep = episode || 1;
                const res = await fetch(`https://api.aniskip.com/v2/skip-times/${animeData.myAnimeListId}/${ep}?types=op&types=ed&types=recap&types=mixed-op&types=mixed-ed&episodeLength=0`).catch(() => null);
                if (res?.ok) {
                    const data = await res.json();
                    if (data.found && data.results?.length > 0) {
                        data.results.forEach(r => {
                            const skipType = r.skipType === 'op' || r.skipType === 'mixed-op' ? 'intro' : 'outro';
                            if (r.skipType === 'recap') return;
                            segments.push({ type: skipType, start: r.interval.startTime, end: r.interval.endTime });
                        });
                    }
                }
            }
            if (segments.length === 0 && type === 'tv') {
                try {
                    const extData = mediaItem.external_ids || await api(`/tv/${mediaItem.id}/external_ids`);
                    if (extData?.imdb_id) {
                        const controller = new AbortController();
                        const timeout = setTimeout(() => controller.abort(), 4000);
                        const res = await fetch(`https://api.introdb.app/v1/intro?imdb=${extData.imdb_id}`, { signal: controller.signal }).catch(() => null);
                        clearTimeout(timeout);
                        if (res?.ok) {
                            const intro = await res.json();
                            if (intro?.start !== undefined && intro?.end !== undefined) {
                                segments.push({ type: 'intro', start: intro.start, end: intro.end });
                            }
                        }
                    }
                } catch {}
            }
        } catch (e) { console.warn('Skip data fetch error:', e); }
        if (version === skipGeneration.current && segments.length > 0) setSkipSegments(segments);
    }, [isAnimeContent, animeData]);

    const performSkip = useCallback((targetTime, segmentType) => {
        if (segmentType) skipDismissedRef.current.add(segmentType);
        try {
            const iframe = document.querySelector('.player-frame iframe');
            if (iframe?.contentWindow) {
                iframe.contentWindow.postMessage(JSON.stringify({ event: 'seek', data: targetTime }), '*');
                iframe.contentWindow.postMessage(JSON.stringify({ event: 'seek', id: 'player', data: targetTime }), '*');
                iframe.contentWindow.postMessage(JSON.stringify({ type: 'seek', value: targetTime }), '*');
                iframe.contentWindow.postMessage({ action: 'seek', time: targetTime }, '*');
            }
        } catch (e) { console.warn('Skip seek error:', e); }
        setActiveSkip(null);
    }, []);

    const checkSkipSegment = useCallback((currentTime) => {
        playerCurrentTimeRef.current = currentTime;
        if (skipSegments.length === 0) { setActiveSkip(null); return; }
        const active = skipSegments.find(s => currentTime >= s.start && currentTime < s.end - 1 && !skipDismissedRef.current.has(s.type));
        if (active && !activeSkip) {
            if (autoSkip) {
                performSkip(active.end, active.type);
                showToast(`⏭ ${active.type === 'intro' ? 'Заставка' : 'Титры'} пропущены`);
                return;
            }
            setActiveSkip(active);
        } else if (!active && activeSkip) {
            setActiveSkip(null);
        }
    }, [skipSegments, activeSkip, autoSkip, performSkip, showToast]);

    const toggleAutoSkip = useCallback(() => {
        const newVal = !autoSkip;
        setAutoSkip(newVal);
        try { localStorage.setItem('hades_auto_skip', String(newVal)); } catch {}
        showToast(newVal ? '⏭ Авто-пропуск включён' : '⏭ Авто-пропуск выключен');
    }, [autoSkip, showToast]);

    const lastDbSyncRef = useRef(0);
    const recorded = useRef('');
    const saveProgress = useCallback((itemId, currentTime, duration, flush = false) => {
        if (!user || !itemId || !Number.isFinite(currentTime) || currentTime < 5) return;
        const kind = media?.media_type || 'movie';
        const now = Date.now();
        const prev = getStoredProgress(itemId, user.id, kind);
        const sameEpisode = kind !== 'tv' || (prev?.season === currentSeason && prev?.episode === currentEpisode);
        const progress = {
            time: Math.floor(currentTime),
            duration: Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : sameEpisode ? prev?.duration || 0 : 0,
            ts: now,
            season: kind === 'tv' ? currentSeason : null,
            episode: kind === 'tv' ? currentEpisode : null,
        };
        try { localStorage.setItem(progressKey(itemId, user.id, kind), JSON.stringify(progress)); } catch { /* quota */ }
        setProgressVersion(v => v + 1);
        if (flush || now - lastDbSyncRef.current >= 30000) {
            lastDbSyncRef.current = now;
            supabase.from('watch_progress').upsert({
                user_id: user.id, item_id: String(itemId), media_type: kind, current_time: progress.time,
                duration: progress.duration, updated_at: new Date(now).toISOString(), season: progress.season, episode: progress.episode,
            }, { onConflict: 'user_id,item_id,media_type' }).then(({ error }) => {
                if (error && lastDbSyncRef.current === now) lastDbSyncRef.current = 0;
            });
            return true;
        }
        return false;
    }, [user, media?.media_type, currentSeason, currentEpisode]);

    const clearProgress = useCallback((itemId, kind = media?.media_type || 'movie') => {
        if (!user) return;
        try { localStorage.removeItem(progressKey(itemId, user.id, kind)); } catch { /* unavailable */ }
        setProgressVersion(v => v + 1);
        supabase.from('watch_progress').delete().eq('user_id', user.id).eq('item_id', String(itemId)).eq('media_type', kind).then(() => {});
    }, [user, media?.media_type]);

    const getProgressPercent = useCallback((itemId, kind = media?.media_type || 'movie') => {
        const p = getStoredProgress(itemId, user?.id, kind);
        return p?.duration ? Math.min(100, Math.max(0, p.time / p.duration * 100)) : 0;
    }, [user, media?.media_type]);

    const recordViewing = useCallback((season, episode, source) => {
        if (!media || !addToHistory) return;
        const key = [media.media_type, media.id, season, episode, source].join(':');
        if (recorded.current === key) return;
        recorded.current = key;
        const tv = media.media_type === 'tv';
        Promise.resolve(addToHistory(media, media.media_type, tv ? season : null, tv ? episode : null, source))
            .then(ok => { if (ok === false && recorded.current === key) recorded.current = ''; });
    }, [media, addToHistory]);

    // Each new title starts with its own episode, time and selected provider.
    const titleKey = media ? media.media_type + ':' + media.id : '';
    const startSeason = media?.last_season || 1;
    const startEpisode = media?.last_episode || 1;
    useLayoutEffect(() => {
        setCurrentSeason(startSeason);
        setCurrentEpisode(startEpisode);
        setPlayerSource('');
        setPlayerUrl('');
        setActiveSkip(null);
        setSkipSegments([]);
        recorded.current = '';
        skipGeneration.current++;
        lastProgressSaveRef.current = 0;
        lastDbSyncRef.current = 0;
    }, [titleKey, startSeason, startEpisode]);

    const playSource = useCallback((url, name, season = currentSeason, episode = currentEpisode, opts = {}) => {
        if (!media || !url) return;
        let target;
        try { target = new URL(url, window.location.origin); } catch { /* invalid source */ }
        if (!target || target.protocol !== 'https:' || target.origin === window.location.origin || target.username || target.password) {
            setPlayerSource(name);
            setPlayerUrl('');
            setPlayerError(true);
            return;
        }
        if (name === 'RUTUBE' && target.origin === 'https://rutube.ru' && !opts.fromStart) {
            const saved = getStoredProgress(media.id, user?.id, 'movie');
            if (saved?.time >= 20 && saved.duration > 0 && saved.time < saved.duration * .9) {
                target.searchParams.set('t', Math.floor(saved.time));
            }
        }
        rutubePlaying.current = false;
        durationHint.current = 0;
        setPlayerUrl(target.href);
        setPlayerSource(name);
        setPlayerLoaded(false);
        setPlayerError(false);
        lastProgressSaveRef.current = 0;
        lastDbSyncRef.current = 0;
        loadSkipData(media, media.media_type, season, episode);
        if (!opts.auto) {
            try { localStorage.setItem('hades_preferred_source', name); } catch { /* storage disabled */ }
            recordViewing(season, episode, name);
            tg?.HapticFeedback?.impactOccurred?.('medium');
        }
    }, [currentSeason, currentEpisode, media, tg, loadSkipData, recordViewing, user?.id]);

    const updatePlayerEpisode = useCallback((season, episode) => {
        if (!playerUrl || !media) return;
        const src = FALLBACK_SOURCES.find(s => s.name === playerSource);
        if (src) {
            playSource(src.getUrl(media.id, media.media_type, season, episode), playerSource, season, episode);
        } else {
            recordViewing(season, episode, playerSource);
            loadSkipData(media, media.media_type, season, episode);
        }
    }, [playerUrl, media, playerSource, playSource, recordViewing, loadSkipData]);

    // An open player or a paused tab is not evidence of playback.
    useEffect(() => {
        if (!playerUrl || !media) return;
        let lastTime = 0, lastSent = 0, length = 0;
        const flush = () => {
            if (lastTime >= 5 && lastTime !== lastSent && saveProgress(media.id, lastTime, length, true)) lastSent = lastTime;
        };
        const onVisibility = () => { if (document.hidden) flush(); };
        const handlePlayerMessage = event => {
            const frame = document.querySelector('.player-frame.inline iframe');
            if (!frame?.contentWindow || event.source !== frame.contentWindow) return;
            if (playerSource === 'RUTUBE' && event.origin !== 'https://rutube.ru') return;
            let data = event.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch { return; }
            }
            if (!data || typeof data !== 'object') return;
            if (data.type === 'player:durationChange' || data.event === 'duration' || data.key === 'kodik_player_duration_update') {
                const seconds = Number(data.data?.duration ?? data.data ?? data.value ?? data.duration);
                if (Number.isFinite(seconds) && seconds > 0) durationHint.current = seconds;
                return;
            }
            if (playerSource === 'RUTUBE') {
                if (data.type === 'player:playStart') rutubePlaying.current = true;
                if (data.type === 'player:changeState') {
                    const state = data.data?.state;
                    if (state === 'playing') rutubePlaying.current = true;
                    if (['pause', 'paused', 'stop', 'stopped', 'ended'].includes(state)) {
                        rutubePlaying.current = false;
                        flush();
                    }
                }
                if (!rutubePlaying.current) return;
            }
            // Some embeds announce playback without publishing a timeline.
            const action = data.event || data.key || data.type;
            if (['play', 'playing', 'kodik_player_play', 'player:playStart'].includes(action)
                || (data.type === 'player:changeState' && data.data?.state === 'playing')
                || (data.type === 'PLAYER_EVENT' && data.data?.event === 'play')) {
                recordViewing(currentSeason, currentEpisode, playerSource);
            }
            const pos = playerPosition(data);
            if (!pos || pos.time <= 3) return;
            if (pos.duration > 0) durationHint.current = pos.duration;
            length = durationHint.current;
            lastTime = Math.floor(pos.time);
            const now = Date.now();
            if (pos.time >= 5 && now - lastProgressSaveRef.current >= 10000) {
                lastProgressSaveRef.current = now;
                if (saveProgress(media.id, lastTime, length)) lastSent = lastTime;
                recordViewing(currentSeason, currentEpisode, playerSource);
            }
            checkSkipSegment(pos.time);
        };
        window.addEventListener('message', handlePlayerMessage);
        window.addEventListener('pagehide', flush);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('message', handlePlayerMessage);
            window.removeEventListener('pagehide', flush);
            document.removeEventListener('visibilitychange', onVisibility);
            flush();
        };
    }, [playerUrl, media, saveProgress, checkSkipSegment, recordViewing, currentSeason, currentEpisode, playerSource]);

    return {
        playerUrl, setPlayerUrl,
        currentSeason, setCurrentSeason,
        currentEpisode, setCurrentEpisode,
        playerSource, setPlayerSource,
        playerLoaded, setPlayerLoaded,
        playerError, setPlayerError,
        playerTimerRef,
        skipSegments, setSkipSegments,
        activeSkip, setActiveSkip,
        autoSkip, setAutoSkip,
        playerCurrentTimeRef, skipDismissedRef,
        loadSkipData, checkSkipSegment, performSkip, toggleAutoSkip,
        saveProgress, clearProgress, getProgressPercent, progressVersion,
        playSource, updatePlayerEpisode,
        isRuSource,
    };
}
