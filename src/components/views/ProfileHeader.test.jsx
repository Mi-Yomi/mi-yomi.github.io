import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProfileHeader from './ProfileHeader.jsx';
import { supabase } from '../../lib/api/supabase.js';

vi.mock('../../context/AppContext.jsx', () => ({
    useApp: () => ({
        user: { id: 'existing', email: 'member@example.invalid' },
        userProfile: { username: 'Existing' }, profileTab: 'library', I: {}, friends: [],
    }),
}));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('links an existing account directly in its profile and reflects the server confirmation', async () => {
    const start = vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({
        data: { client_id: '123', nonce: 'once' },
    });
    const finish = vi.spyOn(supabase.auth, 'finishTelegram').mockResolvedValue({ data: { linked: true, label: '@member_tg', can_unlink: true, link_id: 'abc' } });
    const auth = vi.fn((options, callback) => callback({ id_token: 'signed' }));
    vi.stubGlobal('Telegram', { Login: { auth, close: vi.fn() } });
    render(<ProfileHeader />);
    const button = await screen.findByRole('button', { name: 'Привязать Telegram' });
    expect(start).toHaveBeenCalledWith('link');
    fireEvent.click(button);
    expect(await screen.findByText('Telegram привязан')).toBeInTheDocument();
    expect(screen.getByText('@member_tg')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Привязать Telegram' })).not.toBeInTheDocument();
    expect(finish).toHaveBeenCalledWith('link', 'once', 'signed');
    expect(screen.getByText('Existing')).toBeInTheDocument();
});

it('shows an existing link without opening Telegram or issuing another link request', async () => {
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({ data: { linked: true, label: '@member_tg', can_unlink: true, link_id: 'abc' } });
    const finish = vi.spyOn(supabase.auth, 'finishTelegram');
    render(<ProfileHeader />);
    expect(await screen.findByText('Telegram привязан')).toBeInTheDocument();
    expect(screen.getByText('@member_tg')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Привязать Telegram' })).not.toBeInTheDocument();
    expect(finish).not.toHaveBeenCalled();
});

it('keeps the profile unlinked if the server did not confirm the link', async () => {
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({ data: { client_id: '123', nonce: 'once' } });
    vi.spyOn(supabase.auth, 'finishTelegram').mockResolvedValue({ data: {} });
    const auth = vi.fn((options, callback) => callback({ id_token: 'signed' }));
    vi.stubGlobal('Telegram', { Login: { auth, close: vi.fn() } });
    render(<ProfileHeader />);
    fireEvent.click(await screen.findByRole('button', { name: 'Привязать Telegram' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось подтвердить привязку');
    expect(screen.queryByText('Telegram привязан')).not.toBeInTheDocument();
});

it('confirms unlink, allows cancellation and returns to link mode without ending the session', async () => {
    const info = { linked: true, label: '@member_tg', can_unlink: true, link_id: 'abc' };
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValueOnce({ data: info })
        .mockResolvedValue({ data: { client_id: '123', nonce: 'new' } });
    const unlink = vi.spyOn(supabase.auth, 'unlinkTelegram').mockResolvedValue({ data: { linked: false } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('Telegram', { Login: { close: vi.fn() } });
    render(<ProfileHeader />);
    const button = await screen.findByRole('button', { name: 'Отвязать' });
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('@member_tg'));
    expect(unlink).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(unlink).toHaveBeenCalledWith('abc');
    expect(await screen.findByRole('button', { name: 'Привязать Telegram' })).toBeEnabled();
    expect(screen.queryByText('@member_tg')).not.toBeInTheDocument();
    expect(screen.getByText('Existing')).toBeInTheDocument();
});

it('fetches an older link name only after confirming the same Telegram profile', async () => {
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({
        data: { linked: true, link_id: 'abc', can_unlink: true, client_id: '123', nonce: 'once' },
    });
    const finish = vi.spyOn(supabase.auth, 'finishTelegram').mockResolvedValue({
        data: { linked: true, link_id: 'abc', can_unlink: true, label: '@member_tg' },
    });
    const auth = vi.fn((options, callback) => callback({ id_token: 'signed' }));
    vi.stubGlobal('Telegram', { Login: { auth, close: vi.fn() } });
    render(<ProfileHeader />);
    const button = await screen.findByRole('button', { name: 'Показать имя' });
    expect(auth).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByText('@member_tg')).toBeInTheDocument();
    expect(auth).toHaveBeenCalledWith(expect.objectContaining({ scope: ['profile'] }), expect.any(Function));
    expect(finish).toHaveBeenCalledWith('link', 'once', 'signed');
});

it('keeps the only login method available', async () => {
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({
        data: { linked: true, can_unlink: false, label: 'Viewer' },
    });
    render(<ProfileHeader />);
    expect(await screen.findByText('Viewer')).toBeInTheDocument();
    expect(screen.getByText('Единственный способ входа')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отвязать' })).not.toBeInTheDocument();
});
