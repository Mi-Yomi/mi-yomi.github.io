import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useContent from './useContent.js';
import useSocial from './useSocial.js';

const user = { id: 'user' };
const item = { id: 7, title: 'Фильм' };
afterEach(() => vi.unstubAllGlobals());

it('keeps a series with the same id when removing a film and ignores double clicks', async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useContent(user, vi.fn(), 'list'));
    await act(async () => {
        await Promise.all([result.current.toggleWatchlist(item, 'movie'), result.current.toggleWatchlist(item, 'movie')]);
    });
    await act(async () => result.current.toggleWatchlist(item, 'tv'));
    await act(async () => result.current.toggleWatchlist(item, 'movie'));
    expect(result.current.watchlist.map(row => row.media_type)).toEqual(['tv']);
    expect(fetch).toHaveBeenCalledTimes(3);
    const body = JSON.parse(fetch.mock.calls[2][1].body);
    expect(body.action).toBe('delete');
    expect(body.filters).toContainEqual(expect.objectContaining({ key: 'media_type', value: 'movie' }));
});

it('reports failed writes without locally creating a collection or bookmark', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({}, { status: 503 })));
    const toast = vi.fn();
    const { result } = renderHook(() => ({ ...useContent(user, toast, 'list'), ...useSocial(user, toast) }));
    await act(async () => {
        expect(await result.current.saveCollection('Тест', [item])).toBeNull();
        expect(await result.current.toggleWatchlist(item, 'movie')).toBe(false);
    });
    expect(result.current.collections).toEqual([]);
    expect(result.current.watchlist).toEqual([]);
    expect(toast).toHaveBeenCalledTimes(2);
});
