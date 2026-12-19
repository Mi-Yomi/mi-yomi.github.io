import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useContent from './useContent.js';
import useLibrary from './useLibrary.js';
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

it('changes and removes a movie status without changing a series with the same id', async () => {
    const fetch = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useLibrary(user, vi.fn()));
    const save = (type, status) => act(async () => { await result.current.setItemStatus(item, type, status); });
    await save('movie', 'planned');
    await save('tv', 'watching');
    await save('movie', 'completed');
    expect(result.current.getItemStatus(7, 'movie')).toBe('completed');
    expect(result.current.library).toHaveLength(2);
    expect(JSON.parse(fetch.mock.calls[0][1].body).onConflict).toBe('user_id,item_id,media_type');
    fetch.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    await save('movie', 'completed');
    expect(result.current.getItemStatus(7, 'movie')).toBe('completed');
    await save('movie', 'completed');
    expect(result.current.getItemStatus(7, 'movie')).toBeNull();
    expect(result.current.getItemStatus('7', 'tv')).toBe('watching');
    const request = JSON.parse(fetch.mock.calls.at(-1)[1].body);
    expect(request.action).toBe('delete');
    expect(request.filters).toContainEqual({ op: 'eq', key: 'media_type', value: 'movie' });
});

it('requests the last day of activity only for friends and skips hidden titles', async () => {
    const fetch = vi.fn(async () => Response.json({ data: [
        { item_id: 1, profiles: { hidden_items: ['1'] } }, { item_id: 2 },
    ] }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useSocial(user, vi.fn()));
    act(() => result.current.setFriends([{ id: 'friend' }]));
    await act(async () => { await result.current.loadFriendsActivity(); });
    expect(result.current.friendsActivity).toEqual([{ item_id: 2 }]);
    expect(JSON.parse(fetch.mock.calls[0][1].body).filters).toEqual([
        { op: 'in', key: 'user_id', value: ['friend'] },
        { op: 'gte', key: 'watched_at', value: expect.any(String) },
    ]);
});
