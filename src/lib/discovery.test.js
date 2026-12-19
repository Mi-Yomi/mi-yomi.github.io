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
