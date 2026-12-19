import { useCallback, useEffect, useRef, useState } from 'react';
import { I } from '../../lib/icons.jsx';
import { anixartFindRelease, anixartRelease, anixartTypes, anixartSources, anixartEpisodes } from '../../lib/api/anixart.js';

/**
 * Anixart anime controls — a compact row of selects (season/part, voiceover, episode)
 * shown just above the player, plus the Anixart rating. Picking any of them feeds the
 * chosen episode URL to the shared iframe via onPlay().
 */
export default function AnixartPanel({ media, onPlay, episode = 1 }) {
    const [status, setStatus] = useState('searching'); // searching | ready | notfound
    const [seasons, setSeasons] = useState([]);         // [{ id, label }] from related_releases
    const [activeReleaseId, setActiveReleaseId] = useState(null);
    const [grade, setGrade] = useState(null);
    const [types, setTypes] = useState([]);             // voiceovers
    const [typeId, setTypeId] = useState(null);
    const [episodes, setEpisodes] = useState([]);
    const [activeEp, setActiveEp] = useState(null);
    const [epLoading, setEpLoading] = useState(false);
    const onPlayRef = useRef(onPlay);
    onPlayRef.current = onPlay;
    const episodeRef = useRef(episode);
    const episodeRequest = useRef(0);

    const cancelEpisodes = useCallback(() => { episodeRequest.current++; }, []);
    const loadType = useCallback(async (releaseId, tId, manual) => {
        const request = ++episodeRequest.current;
        setTypeId(tId);
        setEpLoading(true);
        setEpisodes([]);
        setActiveEp(null);
        onPlayRef.current(null);
        const sources = await anixartSources(releaseId, tId);
        if (request !== episodeRequest.current) return;
        const preferred = sources.find(s => !/kodik/i.test(s.name));
        const ordered = preferred ? [preferred, ...sources.filter(s => s !== preferred)] : sources;
        for (const source of ordered) {
            const eps = await anixartEpisodes(releaseId, tId, source.id);
            if (request !== episodeRequest.current) return;
            const usable = eps.filter(ep => ep.url);
            if (!usable.length) continue;
            const ep = usable.find(e => Number(e.position) === Number(episodeRef.current)) || usable[0];
            episodeRef.current = ep.position;
            setEpisodes(usable);
            setEpLoading(false);
            setActiveEp(ep.position);
            onPlayRef.current(ep.url, ep.position, manual);
            return;
        }
        setEpLoading(false);
        onPlayRef.current(false);
    }, []);

    // media -> find release, seasons (related parts) and rating
    useEffect(() => {
        let cancelled = false;
        (async () => {
            setStatus('searching'); setSeasons([]); setActiveReleaseId(null); setGrade(null);
            setTypes([]); setTypeId(null); setEpisodes([]); setActiveEp(null);
            const lite = await anixartFindRelease(media);
            if (cancelled) return;
            if (!lite) { setStatus('notfound'); onPlayRef.current(false); return; }
            const full = await anixartRelease(lite.id);
            if (cancelled) return;
            const rel = full || lite;
            setGrade(typeof rel.grade === 'number' && rel.grade > 0 ? rel.grade : null);
            let list = (rel.related_releases && rel.related_releases.length)
                ? rel.related_releases
                : [{ id: lite.id, title_ru: lite.title_ru, title_original: lite.title_original, year: lite.year }];
            const seen = new Set();
            list = list.filter(r => !seen.has(r.id) && seen.add(r.id));
            setSeasons(list.map(r => ({ id: r.id, label: (r.title_ru || r.title_original || `#${r.id}`) + (r.year ? ` (${r.year})` : '') })));
            setActiveReleaseId(lite.id);
            setStatus('ready');
        })();
        return () => { cancelled = true; };
    }, [media]);

    // active release (season) -> voiceovers, auto-select the first
    useEffect(() => {
        if (!activeReleaseId) return;
        let cancelled = false;
        (async () => {
            setTypes([]); setTypeId(null); setEpisodes([]); setActiveEp(null);
            const t = await anixartTypes(activeReleaseId);
            if (cancelled) return;
            setTypes(t);
            if (t[0]) loadType(activeReleaseId, t[0].id, false);
            else { setEpLoading(false); onPlayRef.current(false); }
        })();
        return () => { cancelled = true; cancelEpisodes(); };
    }, [activeReleaseId, loadType, cancelEpisodes]);

    if (status === 'searching') return <div className="anixart-bar"><span className="player-tab-dot" /> Ищем на Anixart…</div>;
    if (status === 'notfound') return <div className="anixart-bar anixart-bar-muted">На Anixart не найдено — выберите другой плеер выше</div>;

    const playEp = (pos) => {
        const ep = episodes.find(e => String(e.position) === String(pos));
        if (ep) { episodeRef.current = ep.position; setActiveEp(ep.position); onPlay(ep.url, ep.position, true); }
    };

    return (
        <div className="anixart-controls">
            {seasons.length > 1 && (
                <label className="anixart-field">
                    <span className="anixart-field-label">Сезон / часть</span>
                    <select className="anixart-select" value={activeReleaseId || ''} onChange={e => {
                        episodeRef.current = 1;
                        onPlayRef.current(null);
                        setActiveReleaseId(Number(e.target.value));
                    }}>
                        {seasons.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                </label>
            )}
            <label className="anixart-field">
                <span className="anixart-field-label">Озвучка</span>
                <select className="anixart-select" disabled={!types.length} value={typeId || ''} onChange={e => loadType(activeReleaseId, Number(e.target.value), true)}>
                    {types.map(t => <option key={t.id} value={t.id}>{t.name}{t.episodes_count ? ` · ${t.episodes_count}` : ''}</option>)}
                </select>
            </label>
            <label className="anixart-field">
                <span className="anixart-field-label">Серия{epLoading ? ' …' : ''}</span>
                <select className="anixart-select" value={activeEp || ''} onChange={e => playEp(e.target.value)} disabled={epLoading || episodes.length === 0}>
                    {episodes.map(ep => <option key={ep.position} value={ep.position}>{ep.name || `Серия ${ep.position}`}</option>)}
                </select>
            </label>
            {grade ? <span className="anixart-grade">{I.star} {grade.toFixed(2)}</span> : null}
        </div>
    );
}
