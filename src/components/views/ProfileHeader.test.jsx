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
    const finish = vi.spyOn(supabase.auth, 'finishTelegram').mockResolvedValue({ data: { linked: true } });
    const auth = vi.fn((options, callback) => callback({ id_token: 'signed' }));
    vi.stubGlobal('Telegram', { Login: { auth, close: vi.fn() } });
    render(<ProfileHeader />);
    const button = await screen.findByRole('button', { name: 'Привязать Telegram' });
    expect(start).toHaveBeenCalledWith('link');
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Telegram привязан' })).toBeDisabled();
    expect(finish).toHaveBeenCalledWith('link', 'once', 'signed');
    expect(screen.getByText('Existing')).toBeInTheDocument();
});

it('shows an existing link without opening Telegram or issuing another link request', async () => {
    vi.spyOn(supabase.auth, 'startTelegram').mockResolvedValue({ data: { linked: true } });
    const finish = vi.spyOn(supabase.auth, 'finishTelegram');
    render(<ProfileHeader />);
    expect(await screen.findByRole('button', { name: 'Telegram привязан' })).toBeDisabled();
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
