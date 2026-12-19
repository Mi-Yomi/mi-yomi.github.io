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

describe('session storage', () => {
  it('preserves a working session only in memory if the browser refuses writes', async () => {
    const { supabase, isTemporarySession, hasSavedSession } = await import('./supabase.js');
    localStorage.setItem('hades_local_api_token', 'previous');
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      const session = { access_token: 'temporary', user: { id: 'test' } };
      fetch.mockResolvedValue({ ok: true, json: async () => ({ session }) });
      const result = await supabase.auth.signInWithPassword({ email: 'a@example.invalid', password: 'test' });
      expect(result.error).toBeNull();
      expect(isTemporarySession()).toBe(true);
      expect(localStorage.getItem('hades_local_api_token')).toBeNull();
      await supabase.auth.signOut();
      expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe('Bearer temporary');
      expect(hasSavedSession()).toBe(false);
    } finally {
      write.mockRestore();
    }
  });

  it.each(['/?auth_token=example%2525#movie/7', '/#auth_token=example%2525'])('reads a sign-in redirect once and cleans the URL %s', async url => {
    window.history.replaceState({}, '', url);
    fetch.mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'expired' }) });
    const { supabase } = await import('./supabase.js');
    await supabase.auth.getSession();
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer example%25');
    expect(window.location.href).not.toContain('auth_token');
    expect(window.location.hash).toBe(url.includes('movie/') ? '#movie/7' : '');
    expect(localStorage.getItem('hades_local_api_token')).toBeNull();
  });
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

describe('initial grouped reads', () => {
  async function signedIn(supported = true) {
    const { supabase } = await import('./supabase.js');
    fetch.mockResolvedValueOnce(Response.json({
      session: { access_token: 'test-session', user: { id: 'one' }, batch_reads: supported },
    }));
    await supabase.auth.signInWithPassword({ email: 'one@example.invalid', password: 'test-only' });
    return supabase;
  }

  it('shares a single roundtrip, keeping pagination, count and per-table errors', async () => {
    const api = await signedIn();
    fetch.mockResolvedValueOnce(Response.json({ data: [
      { data: [{ id: 9 }], count: 127 },
      { status: 403, error: 'Недоступно' },
      { data: [], count: 12 },
    ] }));
    const [history, library, reviews] = await Promise.all([
      api.from('history').select('*').limit(1).single(),
      api.from('user_library').select('*'),
      api.from('reviews').select('id', { head: true, count: 'exact' }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(fetch.mock.calls[1][1].body);
    expect(payload.queries.map(q => q.table)).toEqual(['history', 'user_library', 'reviews']);
    expect(history).toMatchObject({ data: { id: 9 }, count: 127 });
    expect(library.error.status).toBe(403);
    expect(reviews).toMatchObject({ data: null, count: 12 });
  });

  it('sends mutations, pictures and all reads on a legacy server independently', async () => {
    for (const enabled of [true, false]) {
      const api = await signedIn(enabled);
      fetch.mockResolvedValue(Response.json({ data: [] }));
      await Promise.all([api.from('favorites').upsert({ id: '1' }), api.from('profiles').select('avatar_url')]);
      expect(fetch.mock.calls.slice(-2).map(([, opts]) => JSON.parse(opts.body).action)).toEqual(['upsert', 'select']);
      if (!enabled) {
        await Promise.all([api.from('history').select('*'), api.from('watchlist').select('*')]);
        expect(fetch.mock.calls.slice(-2).map(([, opts]) => JSON.parse(opts.body).action)).toEqual(['select', 'select']);
      }
    }
  });

  it('retries only reads individually if the server rolls back between requests', async () => {
    const api = await signedIn();
    fetch.mockResolvedValueOnce(Response.json({}, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'one' }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'two' }] }));
    const result = await Promise.all([api.from('history').select('*'), api.from('favorites').select('*')]);
    expect(result.map(r => r.data[0].id)).toEqual(['one', 'two']);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('discards a late startup snapshot only for lists changed since sign-in', async () => {
    const api = await signedIn();
    let finish;
    const started = new Promise(resolve => {
      fetch.mockImplementationOnce(() => new Promise(done => { finish = done; resolve(); }));
    });
    const result = Promise.all([api.from('user_library').select('*'), api.from('history').select('*')]);
    await started;
    const updated = { item_id: '7', status: 'planned' };
    fetch.mockResolvedValueOnce(Response.json({ data: [updated] }))
      .mockResolvedValueOnce(Response.json({ data: [updated] }));
    await api.from('user_library').upsert(updated);
    finish(Response.json({ data: [{ data: [] }, { data: [{ item_id: '2' }] }] }));
    const [library, history] = await result;
    expect(library.data).toEqual([updated]);
    expect(history.data).toEqual([{ item_id: '2' }]);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(JSON.parse(fetch.mock.calls[3][1].body).table).toBe('user_library');
  });

  it('never sends a queued read with a different session', async () => {
    const api = await signedIn();
    const read = api.from('favorites').select('*').execute();
    localStorage.clear();
    expect((await read).error.status).toBe(409);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
