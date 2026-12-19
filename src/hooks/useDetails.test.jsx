import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useDetails from './useDetails.js';

afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

const mockApi = reply => {
    const fetch = vi.fn(async (url, opts) => {
        if (url.endsWith('/query')) return Response.json({ data: [] });
        return reply(new URL(url, 'https://providers.invalid'), opts);
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
};

const title = (id, fields) => ({ id, title: 'Фильм ' + id, external_ids: {}, ...fields });

it('opens a preview before the network responds and uses one title request even with 25 seasons', async () => {
    let finish;
    const fetch = mockApi(() => new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(useDetails);
    let pending;
    act(() => { pending = result.current.openDetails({ id: 22, name: 'Сериал' }, 'tv'); });
    expect(result.current.detailsOpen).toBe(true);
    expect(result.current.media.name).toBe('Сериал');
    const data = {
        id: 22, name: 'Сериал', external_ids: {},
        seasons: Array.from({ length: 26 }, (_, season_number) => ({ season_number, episode_count: 7 })),
        credits: { cast: [{ name: 'Анна' }] },
        recommendations: { results: [{ id: 11 }] },
        videos: { results: [
            { site: 'YouTube', key: 'en', type: 'Trailer', iso_639_1: 'en' },
            { site: 'YouTube', key: 'ru', type: 'Trailer', iso_639_1: 'ru' },
        ] },
    };
    await act(async () => { finish(Response.json(data)); await pending; });
    const tmdb = fetch.mock.calls.filter(([url]) => url.includes('themoviedb'));
    expect(tmdb).toHaveLength(1);
    expect(tmdb[0][0]).toContain('append_to_response=credits,external_ids,videos,recommendations');
    expect(result.current.seasonsData).toHaveLength(25);
    expect(result.current.seasonsData[0].season_number).toBe(1);
    expect(result.current.videos.map(v => v.key)).toEqual(['ru', 'en']);
    expect(result.current.media.credits.cast[0].name).toBe('Анна');
    expect(result.current.recommendations[0].id).toBe(11);
    const query = fetch.mock.calls.find(([url]) => url.endsWith('/query'));
    expect(JSON.parse(query[1].body).filters).toContainEqual({ op: 'eq', key: 'media_type', value: 'tv' });
});

it('does not reopen a closed title or replace another with late data', async () => {
    const replies = {};
    mockApi(url => new Promise(resolve => { replies[url.pathname.split('/').pop()] = resolve; }));
    const { result } = renderHook(useDetails);
    let first, second;
    act(() => { first = result.current.openDetails({ id: 23 }); });
    act(() => { second = result.current.openDetails({ id: 24 }); });
    await act(async () => { replies[24](Response.json(title(24))); await second; });
    await act(async () => { replies[23](Response.json(title(23))); await first; });
    expect(result.current.media.id).toBe(24);
    act(() => { first = result.current.openDetails({ id: 25 }); });
    act(() => result.current.closeDetails());
    await act(async () => { replies[25](Response.json(title(25))); await first; });
    expect(result.current.media).toBeNull();
    expect(result.current.detailsOpen).toBe(false);
});

it('has a retry for a failed deep link and closes without leaving the site', async () => {
    let failed = true;
    mockApi(() => failed ? Response.json({}, { status: 502 }) : Response.json(title(26)));
    window.history.replaceState(null, '', '/#movie/26');
    const { result } = renderHook(useDetails);
    await act(async () => result.current.openDetails({ id: '26' }, 'movie', { skipPush: true }));
    expect(result.current.detailsError).toBe(true);
    failed = false;
    await act(async () => result.current.retryDetails());
    await waitFor(() => expect(result.current.media?.id).toBe(26));
    expect(result.current.detailsError).toBe(false);
    act(() => result.current.goBackFromDetails());
    expect(window.location.hash).toBe('');
    expect(result.current.detailsOpen).toBe(false);
});

it('cancels provider lookup when another title is selected', async () => {
    let provider;
    mockApi((url, opts) => {
        if (url.hostname.includes('themoviedb')) {
            const id = Number(url.pathname.split('/').pop());
            return Response.json(title(id, id === 27 ? { external_ids: { imdb_id: 'tt123' } } : {}));
        }
        provider = opts.signal;
        return new Promise((resolve, reject) => provider.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const { result } = renderHook(useDetails);
    await act(async () => result.current.openDetails({ id: 27 }));
    expect(provider.aborted).toBe(false);
    await act(async () => result.current.openDetails({ id: 28 }));
    expect(provider.aborted).toBe(true);
    expect(result.current.sourceLoading).toBe(false);
    expect(result.current.collapsData).toBeNull();
});
