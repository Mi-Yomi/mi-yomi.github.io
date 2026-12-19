import { beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithPopupMock = vi.fn();
const getIdTokenMock = vi.fn();
const initializeAppMock = vi.fn(() => ({ app: 'firebase-app' }));
const getAuthMock = vi.fn(() => ({ auth: 'firebase-auth' }));
const GoogleAuthProviderMock = vi.fn(function GoogleAuthProvider() { return { provider: 'google' }; });

vi.mock('firebase/app', () => ({ initializeApp: initializeAppMock }));
vi.mock('firebase/auth', () => ({
  getAuth: getAuthMock,
  GoogleAuthProvider: GoogleAuthProviderMock,
  signInWithPopup: signInWithPopupMock,
}));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.resetModules();
  vi.clearAllMocks();
  global.fetch = vi.fn();
});

describe('local auth Firebase adapter', () => {
  it('exchanges a Firebase Google ID token for a local HADES session', async () => {
    getIdTokenMock.mockResolvedValue('firebase-id-token');
    signInWithPopupMock.mockResolvedValue({ user: { getIdToken: getIdTokenMock } });
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ session: { access_token: 'local-session-token', user: { id: 'u1', email: 'u@example.com' } } }),
    });

    vi.doMock('../config.js', () => ({
      HADES_API_URL: 'https://hades.20-235-109-146.sslip.io/api',
      FIREBASE_ENABLED: true,
      FIREBASE_CONFIG: { apiKey: 'key', authDomain: 'auth', projectId: 'project', appId: 'app' },
    }));
    const { supabase } = await import('./supabase.js');
    const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google' });

    expect(error).toBeNull();
    expect(initializeAppMock).toHaveBeenCalledOnce();
    expect(signInWithPopupMock).toHaveBeenCalledWith({ auth: 'firebase-auth' }, { provider: 'google' });
    expect(global.fetch).toHaveBeenCalledWith(
      'https://hades.20-235-109-146.sslip.io/api/auth/firebase',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ idToken: 'firebase-id-token', include_profile: true }),
      }),
    );
    expect(localStorage.getItem('hades_local_api_token')).toBe('local-session-token');
    expect(data.session.user.email).toBe('u@example.com');
  });

  it('returns a readable error when Firebase is not configured', async () => {
    vi.doMock('../config.js', () => ({
      HADES_API_URL: 'https://hades.20-235-109-146.sslip.io/api',
      FIREBASE_ENABLED: false,
      FIREBASE_CONFIG: {},
    }));
    const { supabase } = await import('./supabase.js');

    const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google' });

    expect(data).toBeNull();
    expect(error.message).toContain('Firebase Auth не настроен');
  });
});

describe('Telegram sign-in', () => {
  it('stores only the HADES session and notifies the app after verification', async () => {
    const { supabase } = await import('./supabase.js');
    const session = { access_token: 'hades-session', user: { id: 'a' }, profile: { id: 'a' } };
    const listener = vi.fn();
    supabase.auth.onAuthStateChange(listener);
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ session }) });
    await supabase.auth.finishTelegram('login', 'challenge', 'proof');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      action: 'login', nonce: 'challenge', idToken: 'proof', include_profile: true,
    });
    expect(listener).toHaveBeenCalledWith('SIGNED_IN', session);
    expect(localStorage.getItem('hades_local_api_token')).toBe('hades-session');
    expect(localStorage.length).toBe(1);
  });

  it('keeps the current session during linking and failed confirmations', async () => {
    const { supabase } = await import('./supabase.js');
    localStorage.setItem('hades_local_api_token', 'original');
    const listener = vi.fn();
    supabase.auth.onAuthStateChange(listener);
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ nonce: 'challenge', client_id: '123' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ linked: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ linked: false }) })
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: 'expired' }) });
    const { data } = await supabase.auth.startTelegram('link');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer original');
    expect((await supabase.auth.finishTelegram('link', data.nonce, 'proof')).data.linked).toBe(true);
    expect((await supabase.auth.unlinkTelegram('link1')).data.linked).toBe(false);
    expect(fetch.mock.calls[2][0]).toMatch(/\/auth\/telegram\/unlink$/);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ link_id: 'link1' });
    expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer original');
    expect((await supabase.auth.finishTelegram('login', data.nonce, 'proof')).error.status).toBe(401);
    expect(localStorage.getItem('hades_local_api_token')).toBe('original');
    expect(listener).not.toHaveBeenCalled();
  });
});
