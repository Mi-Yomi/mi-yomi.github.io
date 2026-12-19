import { FIREBASE_CONFIG, FIREBASE_ENABLED, HADES_API_URL } from '../config.js';

const TOKEN_KEY = 'hades_local_api_token';
const listeners = new Set();

// Storage can be disabled, or full in a private tab. Keep that session in
// memory only and never revive a previous account after a failed write.
let temporaryToken = null;
function token() {
    if (temporaryToken !== null) return temporaryToken;
    try { return localStorage.getItem(TOKEN_KEY) || ''; }
    catch { return ''; }
}
export const hasSavedSession = () => Boolean(token());
export const isTemporarySession = () => Boolean(temporaryToken);

function setToken(value) {
    try {
        if (value) localStorage.setItem(TOKEN_KEY, value);
        else localStorage.removeItem(TOKEN_KEY);
        temporaryToken = null;
    } catch {
        temporaryToken = value;
        try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
    }
}

function consumeOAuthTokenFromUrl() {
    const url = new URL(window.location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    if (!url.searchParams.has('auth_token') && !fragment.has('auth_token')) return;
    const oauthToken = url.searchParams.get('auth_token') || fragment.get('auth_token');
    url.searchParams.delete('auth_token');
    url.searchParams.delete('auth_error');
    if (fragment.has('auth_token')) url.hash = '';
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
    if (oauthToken) setToken(oauthToken);
}

async function request(path, body = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const t = token();
    if (t) headers.Authorization = `Bearer ${t}`;
    const image = body.table === 'profiles' && ['avatar_url', 'cover_url'].includes(body.select);
    const startup = path === '/auth/session' || path.startsWith('/auth/telegram') || (body.table === 'profiles' && ['select', 'insert'].includes(body.action));
    const controller = new AbortController();
    const timeout = image || (body.table === 'profiles' && body.action === 'update') ? 30000 : startup ? 8000 : 15000;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const res = await fetch(`${HADES_API_URL}${path}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            priority: image ? 'low' : 'auto',
            keepalive: body.table === 'watch_progress' && body.action === 'upsert',
            signal: controller.signal,
        });
        const json = await res.json().catch(() => null);
        if (path !== '/auth/signout' && token() !== t) {
            return { data: null, error: { message: 'Сеанс изменился', status: 409 }, count: null };
        }
        if (!res.ok || !json) return { data: null, error: { message: json?.error || `HTTP ${res.status}`, status: res.status }, count: null };
        return { data: json.data ?? json, error: null, count: json.count ?? null };
    } catch {
        const message = controller.signal.aborted ? 'Сервер не ответил вовремя' : 'Ошибка соединения с HADES';
        return { data: null, error: { message, status: 0 }, count: null };
    } finally {
        clearTimeout(timer);
    }
}

// Only the first burst of list reads after authentication is grouped. Keep
// profile artwork, mutations and subsequent interactions independent.
let startupReads = null;

async function flushReads(group) {
    group.sent = true;
    if (group.owner !== token()) {
        if (startupReads === group) startupReads = null;
        for (const q of group.reads) q.resolve({ error: { status: 409, message: 'Сеанс изменился' } });
        return;
    }
    const reads = group.reads;
    const res = await request('/query', { action: 'read_many', queries: reads.map(q => q.payload) });
    if (startupReads === group) startupReads = null;
    if (res.error?.status === 400 || res.error?.status >= 500) {
        // A rollback or one invalid query must not disable every independent list.
        for (const q of reads) q.resolve(request('/query', q.payload));
        return;
    }
    reads.forEach(({ payload, resolve }, i) => {
        const part = res.data?.[i];
        if (res.error) resolve(res);
        // An early edit can finish before this initial snapshot arrives.
        else if (group.changed.has(payload.table)) resolve(request('/query', payload));
        else if (Array.isArray(part?.data)) resolve(part);
        else resolve({ error: { status: part?.status || 0, message: part?.error || 'Не удалось загрузить список' } });
    });
}

async function query(payload) {
    const group = startupReads;
    if (group && payload.action !== 'select') {
        const result = await request('/query', payload);
        if (!result.error) group.changed.add(payload.table);
        return result;
    }
    if (!group || group.sent || payload.table === 'profiles' || group.reads.length >= 12) {
        return request('/query', payload);
    }
    return new Promise(resolve => {
        if (!group.reads.length) setTimeout(() => flushReads(group), 0);
        group.reads.push({ payload, resolve });
    });
}

function normalizeSession(payload) {
    const session = payload?.session || null;
    if (session?.access_token) setToken(session.access_token);
    startupReads = session?.batch_reads ? { owner: token(), reads: [], changed: new Set() } : null;
    return session;
}

async function signInWithFirebaseGoogle() {
    if (!FIREBASE_ENABLED) {
        return { data: null, error: { message: 'Firebase Auth не настроен. Добавь VITE_FIREBASE_API_KEY/AUTH_DOMAIN/PROJECT_ID/APP_ID.' } };
    }
    const [{ initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup }] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
    ]);
    const app = initializeApp(FIREBASE_CONFIG);
    const auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken();
    const res = await request('/auth/firebase', { idToken, include_profile: true });
    if (res.error) return { data: null, error: res.error };
    const session = normalizeSession(res.data);
    listeners.forEach(fn => fn('SIGNED_IN', session));
    return { data: { session, user: session?.user }, error: null };
}

class QueryBuilder {
    constructor(table) {
        this.table = table;
        this.action = 'select';
        this.selectColumns = '*';
        this.values = undefined;
        this.filters = [];
        this.orFilters = [];
        this.orderBy = null;
        this.limitValue = null;
        this.offsetValue = null;
        this.endValue = null;
        this.singleMode = false;
        this.maybeSingleMode = false;
        this.countMode = null;
        this.headMode = false;
        this.onConflictValue = null;
    }

    select(columns = '*', opts = {}) { this.action = this.action || 'select'; this.selectColumns = columns; this.countMode = opts?.count || null; this.headMode = !!opts?.head; return this; }
    insert(values) { this.action = 'insert'; this.values = values; return this; }
    update(values) { this.action = 'update'; this.values = values; return this; }
    delete() { this.action = 'delete'; return this; }
    upsert(values, opts = {}) { this.action = 'upsert'; this.values = values; this.onConflictValue = opts?.onConflict || null; return this; }
    eq(key, value) { this.filters.push({ op: 'eq', key, value }); return this; }
    in(key, value) { this.filters.push({ op: 'in', key, value }); return this; }
    gte(key, value) { this.filters.push({ op: 'gte', key, value }); return this; }
    ilike(key, value) { this.filters.push({ op: 'ilike', key, value }); return this; }
    order(key, opts = {}) { this.orderBy = { key, ascending: opts.ascending !== false }; return this; }
    limit(n) { this.limitValue = n; return this; }
    range(start, end) { this.offsetValue = start; this.endValue = end; return this; }
    single() { this.singleMode = true; return this; }
    maybeSingle() { this.maybeSingleMode = true; return this; }

    or(expr = '') {
        this.orFilters = expr.split(',').map(part => {
            const [key, op, ...rest] = part.split('.');
            return { key, op, value: rest.join('.') };
        }).filter(f => f.key && f.op);
        return this;
    }

    async execute() {
        const payload = {
            table: this.table,
            action: this.action || 'select',
            select: this.selectColumns,
            values: this.values,
            filters: this.filters,
            orFilters: this.orFilters,
            order: this.orderBy,
            limit: this.limitValue,
            offset: this.offsetValue,
            end: this.endValue,
            count: this.countMode,
            head: this.headMode,
            onConflict: this.onConflictValue,
        };
        const res = await query(payload);
        if (res.error) return res;
        let data = res.data;
        if (data && !Array.isArray(data) && Array.isArray(data.data)) data = data.data;
        if (this.headMode) data = null;
        if (this.singleMode || this.maybeSingleMode) {
            if (Array.isArray(data)) data = data[0] || null;
        }
        return { data, error: null, count: res.count };
    }

    then(resolve, reject) { return this.execute().then(resolve, reject); }
    catch(reject) { return this.execute().catch(reject); }
    finally(cb) { return this.execute().finally(cb); }
}

export const supabase = {
    auth: {
        async signUp({ email, password }) {
            const res = await request('/auth/signup', { email, password });
            if (res.error) return { data: null, error: res.error };
            return { data: { user: res.data.user, session: null }, error: null };
        },
        startTelegram(action) {
            return request('/auth/telegram/start', { action });
        },
        unlinkTelegram(linkId) {
            return request('/auth/telegram/unlink', { link_id: linkId });
        },
        async finishTelegram(action, nonce, idToken) {
            const res = await request('/auth/telegram', { action, nonce, idToken, include_profile: true });
            if (res.error || action === 'link') return res;
            if (!res.data?.session?.access_token || !res.data.session.user?.id) {
                return { error: { message: 'Не удалось открыть сеанс HADES.' } };
            }
            const session = normalizeSession(res.data);
            listeners.forEach(fn => fn('SIGNED_IN', session));
            return res;
        },
        async signInWithPassword({ email, password }) {
            const res = await request('/auth/signin', { email, password, include_profile: true });
            if (res.error) return { data: null, error: res.error };
            const session = normalizeSession(res.data);
            listeners.forEach(fn => fn('SIGNED_IN', session));
            return { data: { session, user: session?.user }, error: null };
        },
        async getSession() {
            consumeOAuthTokenFromUrl();
            if (!token()) return { data: { session: null }, error: null };
            const res = await request('/auth/session', { include_profile: true });
            if (res.error?.status === 401 || res.data?.session === null) {
                setToken('');
                return { data: { session: null }, error: null };
            }
            if (!res.data?.session?.user?.id) {
                return { data: { session: null }, error: res.error || { message: 'Не удалось проверить вход' } };
            }
            return { data: { session: normalizeSession(res.data) }, error: null };
        },
        onAuthStateChange(callback) {
            listeners.add(callback);
            const onStorage = e => {
                if (e.key === TOKEN_KEY || e.key === null) window.location.reload();
            };
            window.addEventListener('storage', onStorage);
            return { data: { subscription: { unsubscribe() {
                listeners.delete(callback);
                window.removeEventListener('storage', onStorage);
            } } } };
        },
        async signOut() {
            const pending = request('/auth/signout');
            setToken('');
            listeners.forEach(fn => fn('SIGNED_OUT', null));
            return pending;
        },
        async signInWithOAuth({ provider } = {}) {
            if (provider !== 'google') return { data: null, error: { message: 'Поддерживается только Google login.' } };
            try {
                return await signInWithFirebaseGoogle();
            } catch (err) {
                return { data: null, error: { message: err?.message || 'Firebase Google login failed.' } };
            }
        },
    },
    from(table) { return new QueryBuilder(table); },
};
