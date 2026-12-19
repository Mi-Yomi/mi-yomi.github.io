import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useAuth from './useAuth.js';
import useContent from './useContent.js';
import useManga from './useManga.js';
import { supabase } from '../lib/api/supabase.js';

const key = 'hades_local_api_token';
const user = { id: 'test-id', email: 'test@example.invalid' };

afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('keeps the saved login on a temporary session error and clears an expired token', async () => {
    localStorage.setItem(key, 'saved');
    vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(Response.json({}, { status: 503 }))
        .mockResolvedValueOnce(Response.json({ session: null })));
    expect((await supabase.auth.getSession()).error).toBeTruthy();
    expect(localStorage.getItem(key)).toBe('saved');
    expect((await supabase.auth.getSession()).data.session).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
});

it('never inserts a profile or grants access when the profile read fails', async () => {
    localStorage.setItem(key, 'saved');
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ session: { user } }))
        .mockImplementation(async () => Response.json({}, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(useAuth);
    await waitFor(() => expect(result.current.startupError).toBeTruthy());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.current.userApproved).toBe(false);
    expect(result.current.userProfile).toBeNull();
});

it('creates a missing profile only after an empty read and honours its approval status', async () => {
    localStorage.setItem(key, 'saved');
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ session: { user } }))
        .mockResolvedValueOnce(Response.json({ data: [] }))
        .mockResolvedValueOnce(Response.json({ data: [{ ...user, status: 'pending' }] }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(useAuth);
    await waitFor(() => expect(result.current.userProfile?.id).toBe(user.id));
    expect(JSON.parse(fetch.mock.calls[2][1].body).action).toBe('insert');
    expect(result.current.userApproved).toBe(false);
});

it('starts on a compact session, then loads only the artwork currently needed', async () => {
    localStorage.setItem(key, 'saved');
    let finish;
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ session: {
            user, profile: { ...user, status: 'approved', username: 'Alice' },
            deferred_images: ['avatar_url', 'cover_url'],
        } }))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(Response.json({ data: [{ cover_url: 'cover' }] }));
    vi.stubGlobal('fetch', fetch);
    const { result, rerender } = renderHook(tab => useAuth(tab), { initialProps: 'home' });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(result.current.userApproved).toBe(true);
    expect(result.current.newUsername).toBe('Alice');
    expect(JSON.parse(fetch.mock.calls[0][1].body).include_profile).toBe(true);
    expect(JSON.parse(fetch.mock.calls[1][1].body).select).toBe('avatar_url');
    await act(async () => finish(Response.json({ data: [{ avatar_url: 'avatar' }] })));
    expect(result.current.userProfile.avatar_url).toBe('avatar');
    rerender('profile');
    await waitFor(() => expect(result.current.userProfile.cover_url).toBe('cover'));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetch.mock.calls[2][1].body).select).toBe('cover_url');
});

it('does not fetch artwork for a pending account or accept another profile', async () => {
    localStorage.setItem(key, 'saved');
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ session: { user, profile: { ...user, status: 'pending' }, deferred_images: ['avatar_url'] } }))
        .mockResolvedValueOnce(Response.json({ session: { user, profile: { id: 'other', is_admin: true } } }));
    vi.stubGlobal('fetch', fetch);
    const pending = renderHook(useAuth);
    await waitFor(() => expect(pending.result.current.userProfile?.status).toBe('pending'));
    expect(pending.result.current.userApproved).toBe(false);
    pending.unmount();
    const mismatch = renderHook(useAuth);
    await waitFor(() => expect(mismatch.result.current.startupError).toBe(true));
    expect(mismatch.result.current.userApproved).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('hydrates manga from the verified profile without a duplicate read or unchanged writes', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const profile = { ...user, manga_state: { read: { test: { 1: 97 } }, seconds: 100 } };
    renderHook(() => useManga(null, profile));
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(JSON.parse(localStorage.getItem('hades_manga_read_' + user.id)).test[1]).toBe(97);
    expect(fetch).not.toHaveBeenCalled();
});

it('merges newer local progress before syncing it to the same profile', async () => {
    vi.useFakeTimers();
    localStorage.setItem('hades_manga_read_' + user.id, JSON.stringify({ test: { 1: 99 } }));
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: [] }));
    vi.stubGlobal('fetch', fetch);
    const profile = { ...user, manga_state: { read: { test: { 1: 95, 2: 50 } } } };
    renderHook(() => useManga(null, profile));
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.filters).toEqual([{ op: 'eq', key: 'id', value: user.id }]);
    expect(payload.values.manga_state.read.test).toEqual({ 1: 99, 2: 50 });
});

it('aborts a stalled session check instead of silently switching to login', async () => {
    vi.useFakeTimers();
    localStorage.setItem(key, 'saved');
    const fetch = vi.fn((_url, { signal }) => new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
    }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(useAuth);
    await act(() => vi.advanceTimersByTimeAsync(8100));
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(result.current.startupError).toBeTruthy();
    expect(localStorage.getItem(key)).toBe('saved');
});

it('shows trending without waiting for popular and only requests TV on its tab', async () => {
    const fetch = vi.fn(async url => {
        if (url.includes('/movie/popular')) return new Promise(() => {});
        return Response.json({ results: [{ id: 42, backdrop_path: '/bg' }] });
    });
    vi.stubGlobal('fetch', fetch);
    const { result, rerender } = renderHook(tab => useContent(user, vi.fn(), tab), { initialProps: 'home' });
    await waitFor(() => expect(result.current.trending[0]?.id).toBe(42));
    expect(fetch.mock.calls.some(([url]) => url.includes('/tv/'))).toBe(false);
    rerender('tv');
    await waitFor(() => expect(result.current.tvTrending[0]?.id).toBe(42));
});

it('keeps a same-id series hidden when a user makes a legacy film visible', async () => {
    localStorage.setItem(key, 'saved');
    const profile = { id: user.id, status: 'approved', hidden_items: ['12', 'm:story'] };
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ session: { user, profile } }))
        .mockResolvedValueOnce(Response.json({ data: [{ hidden_items: ['tv:12', 'm:story'] }] }))
        .mockResolvedValueOnce(Response.json({}, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(useAuth);
    await waitFor(() => expect(result.current.userApproved).toBe(true));
    expect(result.current.isHidden('movie:12')).toBe(true);
    expect(result.current.isHidden('tv:12')).toBe(true);
    await act(async () => { expect(await result.current.toggleHidden('movie:12')).toBe(false); });
    expect(JSON.parse(fetch.mock.calls[1][1].body).values).toEqual({ hidden_change: { key: 'movie:12', hidden: false } });
    expect(result.current.isHidden('movie:12')).toBe(false);
    expect(result.current.isHidden('tv:12')).toBe(true);
    await act(async () => { expect(await result.current.toggleHidden('m:story')).toBeNull(); });
    expect(result.current.isHidden('m:story')).toBe(true);
});
