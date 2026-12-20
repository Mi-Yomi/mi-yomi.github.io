import { savedTitle } from './utils.js';

const recentWindow = 30 * 86400000;

export function continueWatching(history, getProgress, library, now = Date.now()) {
    const recent = new Map();
    for (const row of history) {
        const id = row.item_id || row.id;
        const type = row.media_type || 'movie';
        const watched = Date.parse(row.watched_at || row.created_at) || 0;
        const saved = getProgress(id, type);
        const positionAt = saved?.time >= 5 ? Number(saved.ts) || 0 : 0;
        const lastSeen = Math.max(watched, positionAt);
        if (!id || !lastSeen || lastSeen < now - recentWindow) continue;
        const entry = savedTitle(library, { id }, type);
        if (['completed', 'dropped'].includes(entry?.status) && lastSeen <= (Date.parse(entry.updated_at) || now)) continue;

        // A newly selected episode can precede the player's first time update.
        const nextEpisode = type === 'tv' && row.last_episode && saved?.episode && watched > positionAt
            && (Number(row.last_episode) !== Number(saved.episode) || Number(row.last_season) !== Number(saved.season));
        const usePosition = !nextEpisode && positionAt > 0 && positionAt >= now - recentWindow;
        const time = usePosition ? Number(saved.time) : 0;
        const percent = time ? (saved.duration > 0 ? time / saved.duration * 100 : 0)
            : nextEpisode ? 0 : Number(row.progress) || 0;
        const key = type + ':' + id;
        if ((recent.get(key)?.lastSeen || 0) >= lastSeen) continue;
        const fromProgress = usePosition && (positionAt >= watched || !row.last_episode);
        recent.set(key, {
            ...row, id, media_type: type, lastSeen, time, percent,
            last_season: fromProgress ? saved.season || row.last_season : row.last_season,
            last_episode: fromProgress ? saved.episode || row.last_episode : row.last_episode,
        });
    }
    return [...recent.values()].filter(item => item.percent < 90)
        .sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 12);
}
