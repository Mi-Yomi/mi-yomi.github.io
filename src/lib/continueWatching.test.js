import { expect, it } from 'vitest';
import { continueWatching } from './continueWatching.js';

const now = Date.now();
const ago = ms => new Date(now - ms).toISOString();
const title = (id, ms = 0) => ({ item_id: String(id), media_type: 'movie', watched_at: ago(ms) });

it('sorts partial playback and history-only activity ahead of older complete telemetry', () => {
    const positions = {
        2: { ts: now - 80, time: 300, duration: 0 },
        3: { ts: now - 70, time: 7, duration: 7200 },
        4: { ts: now - 110, time: 900, duration: 1000 },
        5: { ts: now - 4e9, time: 78, duration: 1000 },
    };
    const rows = [title(5, 4e9), title(2, 90), title(4, 120), title(3, 100), title(1, 20)];
    const items = continueWatching(rows, id => positions[id], [], now);
    expect(items.map(r => r.id)).toEqual(['1', '3', '2']);
    expect(items.map(r => r.time)).toEqual([0, 7, 300]);
    expect(items[2].percent).toBe(0);
});

it('allows a new episode after the previous one ended and follows newer remote progress', () => {
    const tv = { ...title(8, 200), media_type: 'tv', last_season: 2, last_episode: 1 };
    const older = { ts: now - 300, season: 1, episode: 5, time: 950, duration: 1000 };
    expect(continueWatching([tv], () => older, [], now)[0]).toMatchObject({ last_episode: 1, last_season: 2, time: 0, percent: 0 });
    const newer = { ...older, ts: now, time: 400, season: 2, episode: 3 };
    expect(continueWatching([tv], () => newer, [], now)[0]).toMatchObject({ last_episode: 3, last_season: 2, time: 400, percent: 40 });
});

it('respects explicit completed or dropped status, media type, duplicate entries and legacy history', () => {
    const tv = { ...title(2), media_type: 'tv', progress: 55 };
    const library = [{ ...title(2), status: 'completed' }, { ...title(3), status: 'dropped' }];
    const items = continueWatching([title(2), tv, title(3), tv, { ...title(6), progress: 97 }], () => null, library, now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ media_type: 'tv', id: '2', percent: 55, time: 0 });
    expect(continueWatching([], () => ({ ts: now, time: 800 }), [], now)).toEqual([]);
});
