import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../lib/api/tmdb.js';
import useSearch from './useSearch.js';

vi.mock('../lib/api/tmdb.js', () => ({ api: vi.fn() }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    api.mockReset();
    localStorage.clear();
    vi.useRealTimers();
});

const tick = (ms = 300) => act(() => vi.advanceTimersByTimeAsync(ms));

it('debounces typing, ignores late results and does not search again on history changes', async () => {
    const { result } = renderHook(() => useSearch('u1'));
    let finish;
    api.mockResolvedValue({ results: [{ id: 2 }] })
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    act(() => {
        result.current.setSearchOpen(true);
        result.current.setQuery('ma');
    });
    await tick(180);
    expect(api).not.toHaveBeenCalled();
    act(() => result.current.setQuery('mat'));
    await tick();
    expect(api).toHaveBeenCalledTimes(2);
    act(() => result.current.setQuery('matrix'));
    await tick();
    await act(async () => finish({ results: [{ id: 1 }] }));
    await tick(1500);
    expect(api).toHaveBeenCalledTimes(4);
    expect(result.current.searchResults.movie).toEqual([{ id: 2, media_type: 'movie' }]);
    expect(result.current.searchHistory).toEqual(['matrix']);
    expect(localStorage.getItem('hades_search_history_u1')).toBe('["matrix"]');
    act(() => result.current.clearSearchHistory());
    expect(localStorage.getItem('hades_search_history_u1')).toBeNull();
});

it('discovers both media types with their own genre and date fields and resets on close', async () => {
    api.mockResolvedValue({ results: [] });
    const { result } = renderHook(useSearch);
    act(() => {
        result.current.setSearchOpen(true);
        result.current.setSearchFilters({ genre: '28', from: '2019', to: '2025', sort: 'date', rating: '7' });
    });
    await tick(0);
    expect(api).toHaveBeenCalledWith(expect.stringContaining('/discover/movie?sort_by=primary_release_date.desc&with_genres=28&primary_release_date.gte=2019-01-01'));
    expect(api).toHaveBeenCalledWith(expect.stringContaining('/discover/tv?sort_by=first_air_date.desc&with_genres=10759&first_air_date.gte=2019-01-01&first_air_date.lte=2025-12-31&vote_average.gte=7'));
    act(() => result.current.setSearchFilterType('tv'));
    act(() => result.current.setSearchOpen(false));
    expect(result.current.searchFilters).toBeNull();
    expect(result.current.searchFilterType).toBe('all');
    expect(result.current.searchResults).toBeNull();
});

it('distinguishes a failed category from zero matches, retries and filters text matches locally', async () => {
    api.mockResolvedValue({ results: [] }).mockResolvedValueOnce(null);
    const { result } = renderHook(useSearch);
    act(() => {
        result.current.setSearchOpen(true);
        result.current.setQuery('Дюна');
    });
    await tick();
    expect(result.current.searchResults).toEqual({ movie: null, tv: [] });
    api.mockResolvedValueOnce({ results: [
        { id: 1, release_date: '1984-12-01', genre_ids: [878] },
        { id: 2, release_date: '2021-09-01', genre_ids: [878] },
    ] });
    act(() => result.current.retrySearch());
    await tick();
    act(() => result.current.setSearchFilters({ genre: '878', from: '2000' }));
    await tick();
    expect(result.current.searchResults.movie.map(item => item.id)).toEqual([2]);
    expect(api).toHaveBeenCalledTimes(4);
    act(() => result.current.setQuery(''));
    expect(result.current.searchFilters).toBeNull();
    expect(result.current.searchResults).toBeNull();
});

it('keeps search history separate between accounts', () => {
    localStorage.setItem('hades_search_history_u1', '["first"]');
    localStorage.setItem('hades_search_history_u2', '["second"]');
    const { result, rerender } = renderHook(id => useSearch(id), { initialProps: 'u1' });
    expect(result.current.searchHistory).toEqual(['first']);
    act(() => result.current.setSearchOpen(true));
    rerender('u2');
    expect(result.current.searchHistory).toEqual(['second']);
    expect(localStorage.getItem('hades_search_history_u2')).toBe('["second"]');
});

it('renders the first category before the second settles and keeps its position', async () => {
    let finish;
    api.mockResolvedValueOnce({ results: [{ id: 17 }] })
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(() => useSearch('u1'));
    act(() => { result.current.setSearchOpen(true); result.current.setQuery('Дюна'); });
    await tick(225);
    expect(result.current.searchResults).toEqual({ movie: [{ id: 17, media_type: 'movie' }] });
    act(() => result.current.setSearchFilters({ rating: '8' }));
    expect(result.current.searchResults.tv).toBeUndefined();
    await act(async () => finish({ results: [{ id: 21, vote_average: 9 }] }));
    expect(Object.keys(result.current.searchResults)).toEqual(['movie', 'tv']);
    expect(result.current.searchResults.tv[0].id).toBe(21);
});

it('discards an unfinished category on close, without showing a stale result', async () => {
    let finish;
    api.mockResolvedValueOnce({ results: [] }).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(() => useSearch('u1'));
    act(() => { result.current.setSearchOpen(true); result.current.setQuery('Кино'); });
    await tick();
    act(() => result.current.setSearchOpen(false));
    await act(async () => finish({ results: [{ id: 55 }] }));
    expect(result.current.searchResults).toBeNull();
    expect(result.current.searchHistory).toEqual([]);
});

it('fetches the next page only on demand, preserving the other category and removing duplicates', async () => {
    api.mockResolvedValueOnce({ results: [{ id: 1 }, { id: 2 }], total_pages: 2 })
        .mockResolvedValueOnce({ results: [{ id: 1 }], total_pages: 1 })
        .mockResolvedValueOnce({ results: [{ id: 2 }, { id: 3 }], total_pages: 2 });
    const { result } = renderHook(() => useSearch('u1'));
    act(() => { result.current.setSearchOpen(true); result.current.setQuery('A & B'); });
    await tick();
    expect(api).toHaveBeenCalledTimes(2);
    expect(result.current.searchPages.movie.next).toBe(2);
    expect(result.current.searchPages.tv.next).toBeNull();
    await act(() => result.current.loadMoreSearch('movie'));
    expect(api).toHaveBeenLastCalledWith('/search/movie?query=A%20%26%20B&page=2');
    expect(result.current.searchResults.movie.map(item => item.id)).toEqual([1, 2, 3]);
    expect(result.current.searchResults.tv).toEqual([{ id: 1, media_type: 'tv' }]);
    expect(result.current.searchPages.movie.next).toBeNull();
    await act(() => result.current.loadMoreSearch('movie'));
    expect(api).toHaveBeenCalledTimes(3);
});

it('preserves the results on a failed page and retries that same genre and year', async () => {
    api.mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ results: [{ id: 8 }], total_pages: 3 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ results: [{ id: 9 }], total_pages: 3 });
    const { result } = renderHook(useSearch);
    act(() => { result.current.setSearchOpen(true); result.current.setSearchFilters({ genre: '28', from: '2013' }); });
    await tick();
    await act(() => result.current.loadMoreSearch('tv'));
    expect(result.current.searchPages.tv.failed).toBe(true);
    expect(result.current.searchResults.tv.map(item => item.id)).toEqual([8]);
    await act(() => result.current.loadMoreSearch('tv'));
    const first = api.mock.calls[1][0];
    expect(first).toContain('with_genres=10759');
    expect(first).toContain('first_air_date.gte=2013-01-01');
    expect(api.mock.calls.slice(2)).toEqual([[first + '&page=2'], [first + '&page=2']]);
    expect(result.current.searchResults.tv.map(item => item.id)).toEqual([8, 9]);
    expect(result.current.searchPages.tv.next).toBe(3);
});

it('keeps a later page accessible when local filters hide all earlier results', async () => {
    api.mockResolvedValueOnce({ results: [{ id: 8, vote_average: 4 }], total_pages: 2 })
        .mockResolvedValueOnce({ results: [] })
        .mockResolvedValueOnce({ results: [{ id: 9, vote_average: 9 }], total_pages: 2 });
    const { result } = renderHook(useSearch);
    act(() => { result.current.setSearchOpen(true); result.current.setQuery('love'); });
    await tick();
    act(() => result.current.setSearchFilters({ rating: '8' }));
    expect(result.current.searchResults.movie).toEqual([]);
    expect(result.current.searchPages.movie.next).toBe(2);
    await act(() => result.current.loadMoreSearch('movie'));
    expect(result.current.searchResults.movie.map(item => item.id)).toEqual([9]);
    act(() => result.current.setSearchFilters(null));
    expect(result.current.searchResults.movie).toHaveLength(2);
    expect(api).toHaveBeenCalledTimes(3);
});

it('ignores a late page after the query changes and prevents a second request while loading', async () => {
    let finish;
    api.mockResolvedValue({ results: [{ id: 77 }] })
        .mockResolvedValueOnce({ results: [{ id: 8 }], total_pages: 3 })
        .mockResolvedValueOnce({ results: [] })
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { result } = renderHook(useSearch);
    act(() => { result.current.setSearchOpen(true); result.current.setQuery('old'); });
    await tick();
    act(() => { result.current.loadMoreSearch('movie'); });
    expect(result.current.searchPages.movie.loading).toBe(true);
    await act(() => result.current.loadMoreSearch('movie'));
    expect(api).toHaveBeenCalledTimes(3);
    act(() => result.current.setQuery('new'));
    await tick();
    await act(async () => finish({ results: [{ id: 9 }], total_pages: 3 }));
    expect(result.current.searchResults.movie).toEqual([{ id: 77, media_type: 'movie' }]);
    expect(result.current.searchPages.movie.next).toBeNull();
});
