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
