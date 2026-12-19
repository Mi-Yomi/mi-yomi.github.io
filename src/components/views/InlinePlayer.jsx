import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.jsx';
import { I } from '../../lib/icons.jsx';
import { formatWatchTime } from '../../lib/utils.js';
import { allohaPlayerUrl, buildPlayerSources } from '../../lib/playerSources.js';
import AnixartPanel from './AnixartPanel.jsx';

/**
 * Inline player that lives on the details page (no separate full-screen page).
 * Shows an hdrezka/kinogo-style source picker on top of the embedded iframe, plus
 * an episode picker for international balancers that need an explicit season/episode.
 */
export default function InlinePlayer() {
    const {
        media, collapsData, allohaData, isAnimeContent, animeData, sourceLoading,
        playerUrl, setPlayerUrl, playerSource, setPlayerSource, playerLoaded, setPlayerLoaded,
        playerError, setPlayerError, playSource, playerTimerRef,
        currentSeason, setCurrentSeason, currentEpisode, setCurrentEpisode,
        seasonsData, updatePlayerEpisode, activeSkip, performSkip, isRuSource, tg, showToast,
    } = useApp();

    const sources = useMemo(
        () => buildPlayerSources({ media, collapsData, allohaData, isAnimeContent, animeData }),
        [media, collapsData, allohaData, isAnimeContent, animeData]
    );

    const selectedRef = useRef(null);
    const hdrezkaAbortRef = useRef(null);
    const playerFrameRef = useRef(null);
    const [resolveError, setResolveError] = useState('');
    const [verification, setVerification] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [unlabeledEpisodes, setUnlabeledEpisodes] = useState([]);

    const playNamedVoiceover = useCallback((season, episode, missing) => {
        if (!missing.some(item => item?.season === season && item?.episode === episode)) return false;
        const alternative = allohaData?.seasons?.[season]?.episodes?.[episode];
        const voices = Object.values(alternative?.translation || {});
        if (!alternative?.iframe || !voices.length || !voices.every(voice =>
            typeof voice?.translation === 'string' && voice.translation.trim() && !/^(?:rus?|eng?)\d+$/i.test(voice.translation))) return false;
        setCurrentSeason(season);
        setCurrentEpisode(episode);
        playSource(allohaPlayerUrl(alternative.iframe, allohaData.id_kp), 'Alloha', season, episode);
        showToast('Выбран Alloha: для этой серии у HDRezka нет названий озвучек');
        return true;
    }, [allohaData, playSource, setCurrentSeason, setCurrentEpisode, showToast]);

    const urlFor = useCallback((src, s, e) => {
        if (!src) return null;
        if (src.builtinEpisodes) return src.url;
        if (src._fb) return src._fb.getUrl(media.id, media.media_type, s, e);
        return src.url;
    }, [media]);

    const animeSelected = useRef(false);
    const playAnixart = useCallback((url, position, manual) => {
        if (!url) {
            setPlayerLoaded(false);
            setPlayerUrl('');
            setPlayerError(url === false);
            setResolveError(url === false ? 'Anixart не вернул серии. Попробуйте другую озвучку или источник.' : '');
            return;
        }
        const episode = Number(position) || 1;
        setCurrentEpisode(episode);
        playSource(url, 'Anixart', currentSeason, episode, { auto: !manual && !animeSelected.current });
    }, [setPlayerLoaded, setPlayerUrl, setPlayerError, setCurrentEpisode, playSource, currentSeason]);

    const cancelResolve = useCallback(() => {
        hdrezkaAbortRef.current?.abort();
        hdrezkaAbortRef.current = null;
    }, []);

    const selectSource = useCallback((src) => {
        if (!src || !media) return;
        selectedRef.current = media.id;
        if (src.name === playerSource) setAttempt(n => n + 1);
        cancelResolve();
        if (playerTimerRef.current) clearTimeout(playerTimerRef.current);
        setResolveError('');
        setVerification(false);
        setUnlabeledEpisodes([]);
        if (src.special === 'anixart') {
            animeSelected.current = true;
            // Anixart has its own voiceover/episode panel that drives the iframe
            setPlayerSource('Anixart');
            setPlayerUrl('');
            setPlayerLoaded(false);
            setPlayerError(false);
            try { localStorage.setItem('hades_preferred_source', 'Anixart'); } catch { /* ignore */ }
            return;
        }
        if (src.special === 'hdrezka') {
            // Resolve the balancer URL via fetch, then point the iframe straight at it
            // (a 302 from the function drops the Referer cinemar.cc needs).
            const controller = new AbortController();
            hdrezkaAbortRef.current = controller;
            const timer = setTimeout(() => controller.abort(), 20000);
            setPlayerSource('HDRezka'); setPlayerUrl(''); setPlayerLoaded(false); setPlayerError(false);
            fetch(src.resolveUrl, { signal: controller.signal })
                .then(async (r) => {
                    const j = await r.json();
                    if (hdrezkaAbortRef.current !== controller) return;
                    if (!r.ok || !j?.ok || !j.embed) throw new Error(j?.error || 'HDRezka не нашёл плеер с таким названием, годом и типом. Выберите другой источник.');
                    const missing = Array.isArray(j.unlabeledEpisodes) ? j.unlabeledEpisodes : [];
                    setUnlabeledEpisodes(missing);
                    if (!playNamedVoiceover(currentSeason, currentEpisode, missing)) {
                        const url = new URL(j.embed);
                        setVerification(j.verification === true);
                        if (missing.length) {
                            url.searchParams.set('season', currentSeason);
                            url.searchParams.set('episode', currentEpisode);
                        }
                        playSource(url.href, 'HDRezka');
                    }
                })
                .catch((error) => {
                    if (hdrezkaAbortRef.current !== controller) return;
                    setResolveError(error.name === 'AbortError'
                        ? 'HDRezka не ответил вовремя. Попробуйте позже или выберите другой источник.'
                        : error.message);
                    setPlayerError(true);
                })
                .finally(() => clearTimeout(timer));
            return;
        }
        playSource(urlFor(src, currentSeason, currentEpisode), src.name, currentSeason, currentEpisode);
    }, [cancelResolve, media, playerSource, currentSeason, currentEpisode, playSource, urlFor, setPlayerSource, setPlayerUrl, setPlayerLoaded, setPlayerError, playerTimerRef, playNamedVoiceover]);

    useEffect(() => {
        if (playerSource !== 'HDRezka' || !playerUrl || !unlabeledEpisodes.length) return;
        const onEpisode = (event) => {
            if (!playerFrameRef.current || event.source !== playerFrameRef.current.contentWindow || event.origin !== new URL(playerUrl).origin) return;
            let data = event.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch { return; }
            }
            if (data?.event !== 'changeEpisode') return;
            const season = Number(data.season), episode = Number(data.episode);
            if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) return;
            playNamedVoiceover(season, episode, unlabeledEpisodes);
        };
        window.addEventListener('message', onEpisode);
        return () => window.removeEventListener('message', onEpisode);
    }, [playerSource, playerUrl, unlabeledEpisodes, playNamedVoiceover]);

    // Reset selection when the title changes so we re-pick for the new media.
    useEffect(() => {
        selectedRef.current = null;
        animeSelected.current = false;
        setResolveError('');
        setVerification(false);
        setUnlabeledEpisodes([]);
        setPlayerError(false);
        setPlayerUrl('');
        setPlayerLoaded(false);
        return cancelResolve;
    }, [media?.id, media?.media_type, cancelResolve, setPlayerUrl, setPlayerLoaded, setPlayerError]);

    useEffect(() => {
        if (!playerUrl || playerLoaded) return;
        const timer = setTimeout(() => setPlayerError(true), 15000);
        playerTimerRef.current = timer;
        return () => clearTimeout(timer);
    }, [playerUrl, playerLoaded, playerTimerRef, attempt, setPlayerError]);

    // Start the first playable source as soon as the saved preference can be honored.
    useEffect(() => {
        if (!media) return;
        if (selectedRef.current === media.id) return;
        if (sources.length === 0) return;
        let preferred = null;
        try { preferred = localStorage.getItem('hades_preferred_source'); } catch { /* storage disabled */ }
        if (sourceLoading && (preferred
            ? !sources.some(s => s.name === preferred)
            : !sources.some(s => s.id === 'rutube' || s.id === 'collaps'))) return;
        selectedRef.current = media.id;
        // Honor an Anixart preference (its panel auto-loads the first episode)
        if (preferred === 'Anixart' && sources.some(s => s.special === 'anixart')) {
            setPlayerSource('Anixart'); setPlayerUrl('');
            return;
        }
        const pick = sources.find(s => s.name === preferred && !s.special)
            || sources.find(s => s.lang === 'ru' && !s.special)
            || sources.find(s => !s.special);
        if (pick) playSource(urlFor(pick, currentSeason, currentEpisode), pick.name, currentSeason, currentEpisode, { auto: true });
    }, [media, sourceLoading, sources, playSource, urlFor, currentSeason, currentEpisode, setPlayerSource, setPlayerUrl]);

    if (!media) return null;

    const ruSources = sources.filter(s => s.lang === 'ru');
    const enSources = sources.filter(s => s.lang === 'en');
    const isTv = media.media_type === 'tv';
    const builtin = isRuSource(playerSource);
    const activeSrc = sources.find(s => s.name === playerSource);
    const resumeAt = activeSrc?.id === 'rutube' && playerUrl ? Number(new URL(playerUrl).searchParams.get('t')) : 0;
    // Ad-heavy balancers (yohoho) get sandboxed so they can't redirect the whole app
    // or spawn popups, while still being allowed to run their player.
    const frameSandbox = activeSrc?.ads ? 'allow-scripts allow-same-origin allow-forms allow-presentation' : undefined;
    const frameReferrer = activeSrc?.id === 'hdrezka' && !verification
        ? 'unsafe-url'
        : activeSrc?.needsReferrer || verification ? 'origin' : 'no-referrer';
    const numbers = seasonsData.length ? seasonsData.map(s => s.season_number)
        : Array.from({ length: media.number_of_seasons || 1 }, (_, i) => i + 1);
    const maxEp = seasonsData.find(s => s.season_number === currentSeason)?.episode_count ?? 24;

    const retry = () => {
        if (activeSrc && !playerUrl) {
            selectSource(activeSrc);
            return;
        }
        setPlayerError(false);
        setPlayerLoaded(false);
        setAttempt(n => n + 1);
    };

    return (
        <div className="dov-player-wrap">
            <div className="player-picker">
                <div className="player-picker-label">{I.play} Где смотреть</div>
                <div className="player-tabs">
                    {ruSources.map(s => (
                        <button key={s.id} className={`player-tab ${playerSource === s.name ? 'active' : ''}`} aria-pressed={playerSource === s.name} onClick={() => selectSource(s)}>
                            <span className="ru-badge">RU</span> {s.name}
                        </button>
                    ))}
                    {sourceLoading && <span className="player-tab is-loading"><span className="player-tab-dot" /> Ищем озвучки…</span>}
                    {!sourceLoading && ruSources.length === 0 && <span className="player-tab is-empty">Рус. озвучка не найдена</span>}
                </div>
                {enSources.length > 0 && (
                    <div className="player-tabs player-tabs-en">
                        <span className="player-tabs-sub">Англ. / без перевода:</span>
                        {enSources.map(s => (
                            <button key={s.id} className={`player-tab en ${playerSource === s.name ? 'active' : ''}`} aria-pressed={playerSource === s.name} onClick={() => selectSource(s)}>
                                {s.name}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {playerSource === 'Anixart' && (
                <AnixartPanel key={attempt} media={media} episode={currentEpisode} onPlay={playAnixart} />
            )}

            {resumeAt > 0 && (
                <div className="player-resume">
                    <span>{I.clock} Продолжение с {formatWatchTime(resumeAt)}</span>
                    <button onClick={() => playSource(activeSrc.url, activeSrc.name, 1, 1, { auto: true, fromStart: true })}>
                        {I.refresh} С начала
                    </button>
                </div>
            )}

            {verification && playerSource === 'HDRezka' && playerUrl && (
                <div className="player-builtin-hint" role="status">
                    HDRezka может попросить пройти проверку в плеере. Можно выбрать другой источник выше.
                </div>
            )}
            <div className="player-frame inline">
                {playerError && (
                    <div className="player-error-overlay" role="alert">
                        <div className="player-error-icon">{I.alertTriangle}</div>
                        <div className="player-error-text">Источник не отвечает</div>
                        <div className="player-error-hint">{resolveError || 'Выберите другой плеер выше или повторите'}</div>
                        <button className="player-error-btn" onClick={retry}>Повторить</button>
                    </div>
                )}
                {playerUrl ? (
                    <>
                        {!playerLoaded && !playerError && (
                            <div className="player-loading-overlay">
                                <div className="player-loading-spinner"></div>
                                <div className="player-loading-text">Загрузка плеера…</div>
                            </div>
                        )}
                        <iframe
                            ref={playerFrameRef}
                            key={playerUrl + ':' + attempt}
                            onError={() => setPlayerError(true)}
                            src={playerUrl}
                            title={media.title || media.name}
                            allowFullScreen
                            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                            referrerPolicy={frameReferrer}
                            sandbox={frameSandbox}
                            onLoad={() => { setPlayerLoaded(true); setPlayerError(false); if (playerTimerRef.current) clearTimeout(playerTimerRef.current); }}
                        />
                        {activeSkip && (
                            <div className="skip-btn-container">
                                <button className={`skip-btn ${activeSkip.type === 'intro' ? 'intro' : 'outro'}`} onClick={() => { performSkip(activeSkip.end, activeSkip.type); tg?.HapticFeedback?.impactOccurred?.('medium'); }}>
                                    {I.skipForward}
                                    <span className="skip-label"><span className="skip-type">{activeSkip.type === 'intro' ? 'Заставка' : 'Титры'}</span>Пропустить</span>
                                </button>
                            </div>
                        )}
                    </>
                ) : !playerError && (
                    <div className="player-empty">
                        <div className="player-empty-icon">{I.play}</div>
                        <div className="player-empty-text">{playerSource === 'Anixart' ? 'Загрузка Anixart…' : playerSource === 'HDRezka' ? 'Поиск на HDRezka…' : sourceLoading ? 'Загрузка источников…' : 'Выберите плеер выше'}</div>
                    </div>
                )}
            </div>

            {playerSource !== 'Anixart' && isTv && playerUrl && (
                builtin ? (
                    <div className="player-builtin-hint"><span className="ru-badge">RU</span> Сезоны и серии — переключаются <b>внутри плеера {playerSource}</b></div>
                ) : (
                    <div className="episode-picker inline">
                        <div className="episode-picker-header">
                            <div className="episode-picker-title">Сезон {currentSeason}</div>
                            <div className="player-source-badge">{seasonsData.find(s => s.season_number === currentSeason)?.name || `Сезон ${currentSeason}`}</div>
                        </div>
                        <div className="episode-row">
                            {numbers.map(s => (
                                <button key={s} className={`episode-btn ${currentSeason === s ? 'active' : ''}`} aria-pressed={currentSeason === s} onClick={() => { if (s !== currentSeason) { setCurrentSeason(s); setCurrentEpisode(1); updatePlayerEpisode(s, 1); } }}>{s}</button>
                            ))}
                        </div>
                        <div className="episode-picker-title episode-picker-subtitle">Серия {currentEpisode} из {seasonsData.find(s => s.season_number === currentSeason)?.episode_count || '?'}</div>
                        <div className="episode-row">
                            {Array.from({ length: maxEp }, (_, i) => i + 1).map(e => (
                                <button key={e} className={`episode-btn ${currentEpisode === e ? 'active' : ''}`} aria-pressed={currentEpisode === e} onClick={() => { if (e !== currentEpisode) { setCurrentEpisode(e); updatePlayerEpisode(currentSeason, e); } }}>{e}</button>
                            ))}
                        </div>
                    </div>
                )
            )}
        </div>
    );
}
