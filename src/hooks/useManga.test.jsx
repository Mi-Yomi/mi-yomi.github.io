import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useManga from './useManga.js';
import { getCatalog, getTitle, getChapters, getChapterPages } from '../lib/api/mangalib.js';

vi.mock('../lib/api/mangalib.js', () => ({
    getCatalog: vi.fn(), getTitle: vi.fn(), getChapters: vi.fn(),
    getChapterPages: vi.fn(), searchManga: vi.fn(),
}));

afterEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('restores a shared chapter even when loading the list requires a retry', async () => {
    const path = '#manga/test/1/2';
    history.replaceState(null, '', path);
    getTitle.mockResolvedValue({ dir: 'test' });
    getChapters.mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([{ id: 2, volume: '1', number: '2' }]);
    getChapterPages.mockResolvedValue({ pages: [{ url: '/2.png' }] });
    const { result } = renderHook(() => useManga());
    await act(async () => result.current.restoreManga());
    expect(result.current.mangaTitleError).toBe(true);
    await act(() => result.current.openManga(result.current.mangaTitle));
    expect(result.current.mangaReaderOpen).toBe(true);
    expect(location.hash).toBe(path);
    act(() => result.current.closeReader());
    expect(location.hash).toBe('#manga/test');
});

it('clears a missing chapter from the URL and stays on the requested title', async () => {
    history.replaceState(null, '', '#manga/test/1/999');
    getTitle.mockResolvedValue({ dir: 'test' });
    getChapters.mockResolvedValue([{ id: 2, volume: '1', number: '2' }]);
    const warn = vi.fn();
    const { result } = renderHook(() => useManga(warn));
    await act(async () => result.current.restoreManga());
    expect(result.current.mangaReaderOpen).toBe(false);
    expect(location.hash).toBe('#manga/test');
    expect(warn).toHaveBeenCalledOnce();
});

it('ignores the previous feed after switching back to a cached tab', async () => {
    let finish;
    getCatalog.mockResolvedValueOnce([{ dir: 'one' }])
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(() => useManga());
    await act(() => result.current.loadMangaFeed('updated'));
    act(() => { result.current.loadMangaFeed('popular'); });
    await act(() => result.current.loadMangaFeed('updated'));
    expect(result.current.mangaFeedLoading).toBe(false);
    await act(async () => finish([{ dir: 'two' }]));
    expect(result.current.mangaFeed).toEqual([{ dir: 'one' }]);
    expect(getCatalog).toHaveBeenCalledTimes(2);
});

it('does not reopen the old title when a late chapter request resolves', async () => {
    let finish;
    getTitle.mockImplementation(async dir => ({ dir }));
    getChapters.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([{ id: 'new' }]);
    const { result } = renderHook(() => useManga());
    act(() => { result.current.openManga({ dir: 'one' }); });
    act(() => result.current.closeManga());
    await act(() => result.current.openManga({ dir: 'two' }));
    expect(result.current.mangaTitleError).toBe(true);
    await act(() => result.current.openManga({ dir: 'two' }));
    await act(async () => finish([{ id: 'old' }]));
    expect(result.current.mangaTitle.dir).toBe('two');
    expect(result.current.mangaTitleError).toBe(false);
    expect(result.current.mangaChapters).toEqual([{ id: 'new' }]);
});

it('keeps a local removal over stale data, syncs the friend preview atomically and retries once', async () => {
    vi.useFakeTimers();
    const item = { dir: 'page', status: 'reading', ts: 5 };
    const profile = { id: 'reader', manga_state: { library: { page: item } }, manga_reading: [item] };
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({}, { status: 503 }))
        .mockResolvedValueOnce(Response.json({ data: [{ id: 'reader' }] }));
    vi.stubGlobal('fetch', fetch);
    const first = renderHook(() => useManga(null, profile));
    act(() => first.result.current.setMangaStatus(item, 'reading'));
    first.unmount();
    const { result } = renderHook(() => useManga(null, profile));
    expect(result.current.mangaLibrary).toEqual({});
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(fetch).toHaveBeenCalledTimes(2);
    const { values } = JSON.parse(fetch.mock.calls[1][1].body);
    expect(values.manga_reading).toEqual([]);
    expect(values.manga_state.library).toEqual({});
    expect(values.manga_state.removed.page).toBeGreaterThan(item.ts);
});

it('accepts a newer removal from a second device without erasing independent items', () => {
    const profile = { id: 'reader', manga_state: { removed: { a: 50, b: 15 } } };
    const entry = dir => ({ dir, status: 'reading', ts: 25 });
    localStorage.setItem('hades_manga_library_reader', JSON.stringify({ a: entry('a'), b: entry('b') }));
    const { result } = renderHook(() => useManga(null, profile));
    expect(result.current.mangaLibrary).toEqual({ b: entry('b') });
});
