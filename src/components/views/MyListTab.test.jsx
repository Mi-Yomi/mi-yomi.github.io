import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MyListTab from './MyListTab.jsx';
import useContent from '../../hooks/useContent.js';
import { supabase } from '../../lib/api/supabase.js';

const app = vi.hoisted(() => ({}));
vi.mock('../../context/AppContext.jsx', () => ({ useApp: () => app }));
const movie = { item_id: '7', media_type: 'movie', title: 'Я', release_date: '2018-01-10' };
const tv = { item_id: '7', media_type: 'tv', title: 'А', first_air_date: '2020-01-10' };
const button = name => screen.getByRole('button', { name });
const titles = () => screen.getAllByRole('button', { name: /^(Я|А|Б) / }).map(btn => btn.querySelector('.tile-name').textContent);

beforeEach(() => {
    Object.assign(app, {
        user: { id: 'user' }, watchlist: [movie, tv], favorites: [], collections: [],
        history: [movie], olderHistory: [], histCount: 1, library: [{ ...tv, status: 'planned' }],
        saveCollection: vi.fn(), toggleWatchlist: vi.fn(), openDetails: vi.fn(),
        supabase: { from: vi.fn() },
    });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('filters by both media type and id and opens the original title', () => {
    render(<MyListTab />);
    fireEvent.click(button('Не смотрел 1'));
    expect(titles()).toEqual(['А']);
    fireEvent.click(button('А 2020'));
    expect(app.openDetails).toHaveBeenCalledWith({ ...tv, id: '7' }, 'tv');
    fireEvent.click(button('Убрать из списка'));
    expect(app.toggleWatchlist).toHaveBeenCalledWith({ ...tv, id: '7' }, 'tv');
    expect(app.supabase.from).not.toHaveBeenCalled();
});

it('only fetches missing history and accounts for the library', async () => {
    app.histCount = 2;
    app.library = [{ ...movie, status: 'completed' }];
    app.history = [{ item_id: 1, media_type: 'tv' }];
    const range = vi.fn().mockResolvedValue({ data: [tv] });
    const limit = vi.fn().mockResolvedValue({ data: app.history, count: app.histCount });
    const query = { select: () => query, eq: () => query, order: () => query, range, limit };
    vi.spyOn(supabase, 'from').mockReturnValue(query);
    const { result } = renderHook(() => useContent(app.user, vi.fn(), 'list'));
    await act(async () => result.current.loadHistory(app.user.id));
    await waitFor(() => expect(result.current.olderHistory).toEqual([tv]));
    app.olderHistory = result.current.olderHistory;
    render(<MyListTab />);
    await screen.findByRole('button', { name: 'Не смотрел 0' });
    expect(range).toHaveBeenCalledWith(1, 1);
});

it('restores recent entries displaced by undated rows without changing profile pagination', async () => {
    const old = { ...movie, created_at: '2021-01-01' };
    const recent = { ...tv, watched_at: '2026-12-20' };
    const range = vi.fn().mockResolvedValue({ data: [recent] });
    const limit = vi.fn().mockResolvedValue({ data: [old], count: 2 });
    const select = vi.fn(() => query);
    const query = { select, eq: () => query, order: () => query, range, limit };
    vi.spyOn(supabase, 'from').mockReturnValue(query);
    const { result } = renderHook(() => useContent(app.user, vi.fn(), 'list'));
    await act(async () => result.current.loadHistory(app.user.id));
    await waitFor(() => expect(result.current.viewingHistory).toEqual([recent, old]));
    expect(select).toHaveBeenCalledWith(expect.stringContaining('watched_at'));
    expect(result.current.history).toEqual([old]);
});

it('sorts by name and year without changing the order saved on the server', () => {
    const extra = { id: 8, title: 'Б', media_type: 'tv' };
    app.collections = [{ id: 'c', title: 'Кино', items: [movie, tv, extra] }];
    render(<MyListTab />);
    fireEvent.click(button(/^Кино/));
    expect(titles()).toEqual(['Б', 'А', 'Я']);
    const sort = screen.getByRole('combobox');
    fireEvent.change(sort, { target: { value: 'name' } });
    expect(titles()).toEqual(['А', 'Б', 'Я']);
    fireEvent.change(sort, { target: { value: 'year' } });
    expect(titles()).toEqual(['А', 'Я', 'Б']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Убрать из списка' })[0]);
    expect(app.saveCollection).toHaveBeenCalledWith('Кино', [movie, extra], 'c');
    expect(app.toggleWatchlist).not.toHaveBeenCalled();
});

it('discloses public visibility and keeps the name on a failed save', async () => {
    // jsdom currently has no native dialog methods.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    try {
        app.saveCollection.mockResolvedValue(null);
        render(<MyListTab />);
        fireEvent.click(button('Новый список'));
        expect(screen.getByText(/виден другим пользователям/)).toBeVisible();
        expect(button('Создать')).toBeDisabled();
        const name = screen.getByRole('textbox');
        fireEvent.change(name, { target: { value: ' Вечер ' } });
        fireEvent.click(button('Создать'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сохранить');
        expect(app.saveCollection).toHaveBeenCalledWith('Вечер', [], null);
        expect(name).toHaveValue(' Вечер ');
    } finally {
        delete HTMLDialogElement.prototype.showModal;
    }
});
