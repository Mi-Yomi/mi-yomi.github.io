import { expect, it, vi } from 'vitest';
import { animeSlides, moodPath, moods, recommendations } from '../../mobile/lib/discovery.js';

it('sends the selected runtime range for movies and only TV filters for series', () => {
    const ranges = { short: ['1', '90'], medium: ['90', '120'], long: ['120', null], any: [null, null] };
    const params = query => new URL(query, 'https://example.org').searchParams;
    for (const mood of Object.keys(moods)) {
        for (const [duration, range] of Object.entries(ranges)) {
            const movie = params(moodPath(mood, 'movie', duration));
            expect([movie.get('with_runtime.gte'), movie.get('with_runtime.lte')]).toEqual(range);
            const tv = params(moodPath(mood, 'tv', duration));
            expect(tv.has('with_runtime.lte') || tv.has('with_runtime.gte')).toBe(false);
            expect(tv.get('with_genres').split(',').every(id =>
                ['18', '35', '80', '9648', '10759', '10765'].includes(id))).toBe(true);
        }
    }
});

it('interleaves no more than three feeds and excludes watched and duplicate recommendations', async () => {
    const history = [
        { item_id: 3 }, { media_type: 'tv', item_id: 3 }, { item_id: '3' }, { item_id: 4 }, { item_id: 5 },
    ];
    const api = vi.fn()
        .mockResolvedValueOnce({ results: [{ id: 1 }, { id: 1 }, { id: 5 }, { id: 2 }] })
        .mockResolvedValueOnce({ results: [{ id: 1 }, { id: 3 }, { id: 5 }] })
        .mockResolvedValueOnce(null);
    const rows = await recommendations(history, api);
    expect(api).toHaveBeenCalledTimes(3);
    expect(api.mock.calls.map(call => call[0])).toEqual([
        '/movie/3/recommendations', '/tv/3/recommendations', '/movie/4/recommendations',
    ]);
    expect(rows.map(r => r.media_type + ':' + r.id)).toEqual(['movie:1', 'tv:1', 'tv:5', 'movie:2']);
});

it('keeps movie and TV routes distinct without dates or media_type, even for identical IDs', () => {
    const media = { id: 73, backdrop_path: '/art' };
    const slides = animeSlides([{ id: 74 }, media], [media]);
    expect(slides.map(item => [item.media_type, item.id])).toEqual([['tv', 73], ['movie', 73]]);
    expect(media).not.toHaveProperty('media_type');
    expect(animeSlides(Array(8).fill(media), [])).toHaveLength(5);
});

it('mixes favorites with recent history, prioritizes agreement and ignores watched, dropped and older titles', async () => {
    const history = [{ item_id: '99' }, { item_id: '9', media_type: 'tv' }];
    const favorites = [{ item_id: '12' }, { item_id: '14' }];
    const library = [{ item_id: '99', status: 'dropped' }, { item_id: '4', status: 'completed' }];
    const api = vi.fn(async path => {
        if (path.startsWith('/movie/14/')) throw new Error('offline');
        return { results: (path.startsWith('/tv/') ? [7, 3, 10] : [1, 3, 14, 99, 4, 5]).map(id => ({ id, media_type: 'movie' })) };
    });
    const items = await recommendations(history, api, favorites, library, [{ item_id: '5' }]);
    expect(api.mock.calls.map(([path]) => path).sort()).toEqual(['/movie/12/recommendations', '/movie/14/recommendations', '/tv/9/recommendations']);
    expect(items.map(item => item.id)).toEqual([3, 1, 7, 10]);
});

it('works from favorites alone and uses genre affinity beyond the three seeds', async () => {
    const favorites = [1, 2, 3, 4].map(item_id => ({ item_id, genre_ids: item_id === 4 ? [28] : [] }));
    const api = vi.fn(async () => ({ results: [{ id: 7, genre_ids: [18] }, { id: 8, genre_ids: [28] }, { id: 9, adult: true }] }));
    const items = await recommendations([], api, favorites);
    expect(api).toHaveBeenCalledTimes(3);
    expect(items.map(r => r.id)).toEqual([8, 7]);
    expect(await recommendations([], api)).toEqual([]);
});

it('includes a film seed among recent shows when movie preferences are known', async () => {
    const api = vi.fn(async () => null);
    await recommendations([{ item_id: '2', media_type: 'tv' }], api, [
        { item_id: '3', media_type: 'tv' }, { item_id: '4', media_type: 'tv' }, { item_id: '5' },
    ]);
    expect(api).toHaveBeenCalledWith('/movie/5/recommendations');
});

it('spreads sequels out without losing them, including for a profile with only a completed status', async () => {
    const api = vi.fn(async () => ({ results: ['Север', 'Север: Возвращение', 'Север 3', 'Юг'].map((title, i) => ({ id: i + 1, title })) }));
    const items = await recommendations([], api, [], [{ item_id: '12', status: 'completed' }]);
    expect(items.map(item => item.id)).toEqual([1, 4, 2, 3]);
});
