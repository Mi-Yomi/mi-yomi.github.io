#!/usr/bin/env python3
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import traceback
import uuid
from contextlib import closing
from functools import lru_cache
from html import escape, unescape

import jwt
import requests

try:
    import bcrypt
except Exception:
    bcrypt = None
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlparse
from urllib.error import HTTPError
from urllib.request import Request, urlopen

DB_PATH = os.environ.get('HADES_DB_PATH', '/root/apps/hades-api/hades.sqlite')
ALLOWED_ORIGINS = {o.strip() for o in os.environ.get('HADES_ALLOWED_ORIGINS', 'https://mi-yomi.github.io,http://127.0.0.1:5173,http://localhost:5173').split(',') if o.strip()}
ADMIN_EMAIL = os.environ.get('HADES_ADMIN_EMAIL', '').strip().lower()
GOOGLE_CLIENT_ID = os.environ.get('GOOGLE_CLIENT_ID', '').strip()
GOOGLE_CLIENT_SECRET = os.environ.get('GOOGLE_CLIENT_SECRET', '').strip()
HADES_PUBLIC_URL = os.environ.get('HADES_PUBLIC_URL', 'https://hades.20-235-109-146.sslip.io').rstrip('/')
FIREBASE_PROJECT_ID = os.environ.get('FIREBASE_PROJECT_ID', '').strip()
OAUTH_STATE_SECRET = os.environ.get('HADES_OAUTH_STATE_SECRET') or GOOGLE_CLIENT_SECRET or secrets.token_urlsafe(32)
# Where /api/auth/google/callback is allowed to send the browser back to: the web
# app (GitHub Pages or a dev server) and the mobile app's own URL scheme.
OAUTH_REDIRECT_PREFIXES = tuple(p.strip() for p in os.environ.get(
    'HADES_OAUTH_REDIRECT_PREFIXES',
    'https://mi-yomi.github.io,http://localhost:,http://127.0.0.1:,myapp://',
).split(',') if p.strip())
PBKDF2_ROUNDS = 180_000
# Must match the frontend VITE_WHITELIST: 'off' = auto-approve, anything else = admin approval
WHITELIST_ENABLED = os.environ.get('HADES_WHITELIST', 'on') != 'off'
SESSION_TTL_SECONDS = int(os.environ.get('HADES_SESSION_TTL_DAYS', '30')) * 86400
# Sliding-window rate limit for credential endpoints, per client IP
AUTH_RATE_LIMIT = int(os.environ.get('HADES_AUTH_RATE_LIMIT', '20'))
AUTH_RATE_WINDOW = int(os.environ.get('HADES_AUTH_RATE_WINDOW', '600'))

# Shared profiles and activity are filtered in visible_rows().
# Writes require ownership: the owner column must equal the session user id.
#   also_owner  — extra columns that also grant write access to a matched row
#                 (friendships: the recipient accepts/declines the request)
#   admin_write — only admins may write (curated home-screen lists)
#   protected   — fields a non-admin can never set/change on this table
TABLE_RULES = {
    'profiles':             {'owner': 'id', 'protected': ('is_admin', 'status', 'email')},
    'friendships':          {'owner': 'user_id', 'also_owner': ('friend_id',)},
    'notifications':        {'owner': 'user_id'},
    'history':              {'owner': 'user_id'},
    'reviews':              {'owner': 'user_id'},
    'favorites':            {'owner': 'user_id'},
    'user_library':         {'owner': 'user_id'},
    'user_collections':     {'owner': 'user_id'},
    'watchlist':            {'owner': 'user_id'},
    'watch_progress':       {'owner': 'user_id'},
    'review_reactions':     {'owner': 'user_id'},
    'review_comments':      {'owner': 'user_id'},
    'review_comment_likes': {'owner': 'user_id'},
    'curated_lists':        {'owner': 'user_id', 'admin_write': True},
}

# Child-table foreign keys for embedded selects like review_comments(count)
CHILD_FK = {
    'review_comments': ('reviews', 'review_id'),
    'review_comment_likes': ('review_comments', 'comment_id'),
    'review_reactions': ('reviews', 'review_id'),
}


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute('pragma journal_mode=wal')
    conn.execute('pragma foreign_keys=on')
    return conn


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with closing(db()) as c, c:
        c.executescript('''
        create table if not exists users (
          id text primary key,
          email text not null unique,
          password_hash text not null,
          created_at text not null
        );
        create table if not exists telegram_links (
          subject text primary key not null,
          user_id text unique not null references users(id) on delete cascade
        );
        create table if not exists sessions (
          token text primary key,
          user_id text not null references users(id) on delete cascade,
          created_at integer not null
        );
        create table if not exists rows (
          table_name text not null,
          id text not null,
          data text not null,
          created_at integer not null,
          updated_at integer not null,
          primary key (table_name, id)
        );
        create index if not exists rows_table_idx on rows(table_name);
        create index if not exists profile_access_idx on rows(
          id, json_extract(data,'$.status'), json_extract(data,'$.is_admin'), json_extract(data,'$.hidden_items'),
          json_extract(data,'$.username'), json_extract(data,'$.tag'), length(json_extract(data,'$.avatar_url')) > 0
        ) where table_name='profiles' and json_valid(data);
        ''')
        columns = {r['name'] for r in c.execute('pragma table_info(telegram_links)')}
        if 'label' not in columns:
            c.execute("alter table telegram_links add column label text not null default ''")
        if 'link_id' not in columns:
            c.execute('alter table telegram_links add column link_id text')
        c.execute('update telegram_links set link_id=lower(hex(randomblob(16))) where link_id is null')


def now_iso():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def _b64url(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def _unb64url(text):
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def make_oauth_state(redirect_to):
    if not redirect_to:
        redirect_to = 'https://mi-yomi.github.io/'
    payload = {'redirect_to': redirect_to, 'ts': int(time.time()), 'nonce': secrets.token_urlsafe(12)}
    body = _b64url(json.dumps(payload, separators=(',', ':')).encode())
    sig = _b64url(hmac.new(OAUTH_STATE_SECRET.encode(), body.encode(), hashlib.sha256).digest())
    return f'{body}.{sig}'


def verify_oauth_state(state, max_age=600):
    try:
        body, sig = state.split('.', 1)
        expected = _b64url(hmac.new(OAUTH_STATE_SECRET.encode(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            raise ValueError('bad oauth state signature')
        payload = json.loads(_unb64url(body).decode())
        if int(time.time()) - int(payload.get('ts', 0)) > max_age:
            raise ValueError('oauth state expired')
        redirect_to = payload.get('redirect_to') or 'https://mi-yomi.github.io/'
        if not redirect_to.startswith(OAUTH_REDIRECT_PREFIXES):
            raise ValueError('redirect target is not allowed')
        return payload
    except ValueError:
        raise
    except Exception as e:
        raise ValueError('invalid oauth state') from e


def google_callback_url():
    return f'{HADES_PUBLIC_URL}/api/auth/google/callback'


def google_auth_url(state):
    params = {
        'client_id': GOOGLE_CLIENT_ID,
        'redirect_uri': google_callback_url(),
        'response_type': 'code',
        'scope': 'openid email profile',
        'state': state,
        'access_type': 'online',
        'prompt': 'select_account',
    }
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + urlencode(params)


def google_exchange_code(code):
    payload = urlencode({
        'code': code,
        'client_id': GOOGLE_CLIENT_ID,
        'client_secret': GOOGLE_CLIENT_SECRET,
        'redirect_uri': google_callback_url(),
        'grant_type': 'authorization_code',
    }).encode()
    req = Request('https://oauth2.googleapis.com/token', data=payload, headers={'Content-Type': 'application/x-www-form-urlencoded'})
    with urlopen(req, timeout=15) as res:
        return json.loads(res.read().decode())


def google_userinfo(access_token):
    req = Request('https://www.googleapis.com/oauth2/v3/userinfo', headers={'Authorization': f'Bearer {access_token}'})
    with urlopen(req, timeout=15) as res:
        return json.loads(res.read().decode())


# Overridable in tests; resolved lazily so the module imports without google-auth
verify_firebase_token_impl = None


def verify_firebase_id_token(token):
    if not FIREBASE_PROJECT_ID:
        raise ValueError('Firebase Auth is not configured: FIREBASE_PROJECT_ID is missing')
    impl = verify_firebase_token_impl
    if impl is None:
        try:
            from google.auth.transport import requests as google_requests
            from google.oauth2 import id_token as google_id_token
        except ImportError as e:
            raise ValueError('google-auth is not installed on the server') from e
        claims = google_id_token.verify_firebase_token(token, google_requests.Request(), audience=FIREBASE_PROJECT_ID)
    else:
        claims = impl(token, None, audience=FIREBASE_PROJECT_ID)
    email = (claims.get('email') or '').strip().lower()
    if not email or not claims.get('email_verified'):
        raise ValueError('Firebase email is not verified')
    return claims


def default_status(email):
    """Approval status for a freshly created profile, decided ONLY server-side."""
    if ADMIN_EMAIL and email == ADMIN_EMAIL:
        return 'approved'
    return 'pending' if WHITELIST_ENABLED else 'approved'


def is_admin_email(email):
    return bool(ADMIN_EMAIL and (email or '').strip().lower() == ADMIN_EMAIL)


def get_or_create_firebase_user(c, claims):
    info = {
        'sub': claims.get('sub') or claims.get('user_id') or '',
        'email': claims.get('email'),
        'email_verified': claims.get('email_verified'),
        'name': claims.get('name') or claims.get('email', '').split('@')[0],
        'picture': claims.get('picture'),
    }
    return get_or_create_google_user(c, info)


def get_or_create_google_user(c, info):
    email = (info.get('email') or '').strip().lower()
    if not email or not info.get('email_verified'):
        raise ValueError('Google email is not verified')
    row = c.execute('select * from users where email=?', (email,)).fetchone()
    if row:
        return row
    user_id = str(uuid.uuid4())
    created = now_iso()
    c.execute('insert into users(id,email,password_hash,created_at) values(?,?,?,?)', (user_id, email, f'oauth_google${info.get("sub", "")}', created))
    profile = {
        'id': user_id,
        'email': email,
        'username': info.get('name') or email.split('@')[0],
        'avatar_url': info.get('picture'),
        'tag': str(secrets.randbelow(9000)+1000),
        'status': default_status(email),
        'is_admin': is_admin_email(email),
        'created_at': created,
    }
    upsert_row(c, 'profiles', profile)
    return c.execute('select * from users where id=?', (user_id,)).fetchone()


TELEGRAM_ISSUER = 'https://oauth.telegram.org'
TELEGRAM_CLIENT_ID = os.environ.get('HADES_TELEGRAM_CLIENT_ID', '').strip()
_telegram_lock = threading.Lock()
_telegram_challenges = {}


@lru_cache(maxsize=1)
def telegram_keys(period):
    # requests also handles gzip responses from Telegram.
    r = requests.get(TELEGRAM_ISSUER + '/.well-known/jwks.json', timeout=5)
    r.raise_for_status()
    return jwt.PyJWKSet.from_dict(r.json())


def telegram_key(token):
    header = jwt.get_unverified_header(token)
    if header.get('alg') != 'RS256' or not isinstance(header.get('kid'), str):
        raise jwt.InvalidTokenError()
    return telegram_keys(int(time.monotonic()) // 300)[header['kid']]


def telegram_label(claims):
    username = claims.get('preferred_username')
    if isinstance(username, str) and re.fullmatch(r'[a-zA-Z0-9_]{1,32}', username):
        return '@' + username
    name = claims.get('name')
    if isinstance(name, str) and name.strip():
        return ' '.join(name.split())[:64]
    telegram_id = str(claims.get('id', ''))
    return 'ID ' + telegram_id if re.fullmatch(r'[0-9]{1,20}', telegram_id) else ''


def telegram_link_info(c, owner):
    row = c.execute('select label,link_id from telegram_links where user_id=?', (owner['id'],)).fetchone()
    if not row:
        return {}
    return {'linked': True, 'label': row['label'], 'link_id': row['link_id'],
            'can_unlink': owner['password_hash'] != 'oauth_telegram'}


def unlink_telegram(c, headers, body):
    c.execute('begin immediate')
    owner = get_auth_user(c, headers)
    if not owner:
        return 401, {'error': 'Войдите в HADES заново.'}
    if owner['password_hash'] == 'oauth_telegram':
        return 403, {'error': 'Telegram — единственный способ входа в этот профиль.'}
    link_id = body.get('link_id') if isinstance(body, dict) else None
    if not isinstance(link_id, str) or not link_id:
        return 400, {'error': 'Обновите профиль и повторите попытку.'}
    removed = c.execute('delete from telegram_links where user_id=? and link_id=?', (owner['id'], link_id))
    if not removed.rowcount:
        return 409, {'error': 'Привязка изменилась. Обновите профиль.'}
    c.commit()
    return 200, {'linked': False}


def telegram_auth(c, headers, body, start):
    if not re.fullmatch(r'[1-9][0-9]{0,14}', TELEGRAM_CLIENT_ID):
        return 503, {'error': 'Вход через Telegram не настроен.'}
    action = body.get('action') if isinstance(body, dict) else None
    if action not in ('login', 'signup', 'link'):
        return 400, {'error': 'Некорректный запрос Telegram.'}

    owner = None
    info = {}
    if action == 'link':
        owner = get_auth_user(c, headers)
        if not owner:
            return 401, {'error': 'Войдите в HADES заново для привязки Telegram.'}
        if start:
            info = telegram_link_info(c, owner)
            if info.get('label'):
                return 200, info

    binding = hashlib.sha256(headers['Authorization'].encode()).digest() if owner else None
    now = time.monotonic()
    denied = 401, {'error': 'Подтверждение Telegram недействительно. Повторите вход.'}
    # The API is one ThreadingHTTPServer. A restart invalidates unfinished logins.
    with _telegram_lock:
        if start:
            while _telegram_challenges:
                first = next(iter(_telegram_challenges))
                if _telegram_challenges[first][0] > now and len(_telegram_challenges) < 4096:
                    break
                del _telegram_challenges[first]
            nonce = secrets.token_urlsafe(32)
            _telegram_challenges[nonce] = (now + 300, action, binding, info.get('link_id'))
            return 200, {**info, 'nonce': nonce, 'client_id': TELEGRAM_CLIENT_ID}
        nonce = body.get('nonce')
        challenge = _telegram_challenges.pop(nonce, None) if isinstance(nonce, str) else None
    if not challenge or challenge[0] <= now or challenge[1:3] != (action, binding):
        return denied

    token = body.get('idToken')
    if not isinstance(token, str) or not 1 <= len(token) <= 16384:
        return denied
    try:
        claims = jwt.decode(token, telegram_key(token), algorithms=['RS256'],
                            audience=TELEGRAM_CLIENT_ID, issuer=TELEGRAM_ISSUER,
                            options={'require': ['exp', 'iat', 'sub', 'nonce'], 'strict_aud': True})
    except OSError:
        return 503, {'error': 'Нет связи с Telegram. Попробуйте позже.'}
    except (jwt.PyJWTError, KeyError, ValueError, TypeError, OverflowError):
        return denied
    subject = claims['sub']
    if claims['nonce'] != nonce or not isinstance(subject, str) or not 1 <= len(subject) <= 255:
        return denied

    label = telegram_label(claims)
    # Verify first. Serialize concurrent registrations and recheck a link after network I/O.
    c.execute('begin immediate')
    row = c.execute('select u.* from users u join telegram_links t on u.id=t.user_id '
                    'where t.subject=?', (subject,)).fetchone()
    if action == 'link':
        if not get_auth_user(c, headers):
            return denied
        if challenge[3]:
            # A profile refresh cannot change, recreate or transfer a binding.
            if not label:
                return 400, {'error': 'Telegram не передал имя. Повторите подтверждение.'}
            updated = c.execute('update telegram_links set label=? where user_id=? and subject=? and link_id=?',
                                (label, owner['id'], subject, challenge[3]))
            if not updated.rowcount:
                return 409, {'error': 'Подтвердите именно тот аккаунт Telegram, который привязан к профилю.'}
        else:
            if row or telegram_link_info(c, owner):
                return 409, {'error': 'Этот Telegram или профиль HADES уже привязан.'}
            c.execute('insert into telegram_links(subject,user_id,label,link_id) values(?,?,?,?)',
                      (subject, owner['id'], label, secrets.token_hex(16)))
        info = telegram_link_info(c, owner)
        c.commit()
        return 200, info
    if action == 'signup':
        if row:
            return 409, {'error': 'Telegram уже подключён. Выберите «Войти».'}
        uid = str(uuid.uuid4())
        created = now_iso()
        # users.email is NOT NULL UNIQUE. Never look up Telegram accounts by email.
        alias = f'tg-{uid}@telegram.invalid'
        c.execute('insert into users(id,email,password_hash,created_at) values(?,?,?,?)',
                  (uid, alias, 'oauth_telegram', created))
        c.execute('insert into telegram_links(subject,user_id,label,link_id) values(?,?,?,?)',
                  (subject, uid, label, secrets.token_hex(16)))
        name = claims.get('name')
        upsert_row(c, 'profiles', {
            'id': uid, 'username': (name.strip()[:64] if isinstance(name, str) else '') or 'Зритель',
            'tag': str(secrets.randbelow(9000) + 1000), 'created_at': created,
            'status': default_status(''), 'is_admin': False, 'email': '',
        })
        row = c.execute('select * from users where id=?', (uid,)).fetchone()
    if not row:
        return 404, {'error': 'Telegram пока не привязан. Войдите как обычно и откройте «Профиль → Настройки → Привязать Telegram». Для нового аккаунта выберите «Создать».'}
    if action == 'login' and label:
        c.execute('update telegram_links set label=? where subject=? and label<>?', (label, subject, label))
    session = session_response(c, row, make_session(c, row['id']), body)
    c.commit()
    return 200, session


def redirect_response(handler, location):
    handler.send_response(302)
    handler.send_header('Location', location)
    handler.send_header('Cache-Control', 'no-store')
    handler.end_headers()


def hash_password(password, salt=None):
    if salt is None:
        salt = secrets.token_bytes(16)
    if isinstance(salt, str):
        salt = base64.b64decode(salt)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, PBKDF2_ROUNDS)
    return f'pbkdf2_sha256${PBKDF2_ROUNDS}${base64.b64encode(salt).decode()}${base64.b64encode(digest).decode()}'


def verify_password(password, stored):
    try:
        if stored.startswith('supabase_bcrypt$'):
            if bcrypt is None:
                return False
            supabase_hash = stored.split('$', 1)[1]
            return bcrypt.checkpw(password.encode(), supabase_hash.encode())
        if stored.startswith('$2a$') or stored.startswith('$2b$') or stored.startswith('$2y$'):
            if bcrypt is None:
                return False
            return bcrypt.checkpw(password.encode(), stored.encode())
        scheme, rounds, salt_b64, digest_b64 = stored.split('$')
        if scheme != 'pbkdf2_sha256':
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        got = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, int(rounds))
        return hmac.compare_digest(got, expected)
    except Exception:
        return False


def public_user(row):
    return {'id': row['id'], 'email': row['email']}


def make_session(c, user_id):
    token = secrets.token_urlsafe(48)
    # Opportunistic cleanup so the table doesn't accumulate dead tokens forever
    if SESSION_TTL_SECONDS:
        c.execute('delete from sessions where created_at < ?', (int(time.time()) - SESSION_TTL_SECONDS,))
    c.execute('insert into sessions(token,user_id,created_at) values(?,?,?)', (token, user_id, int(time.time())))
    return token


def get_auth_user(c, headers):
    auth = headers.get('authorization') or headers.get('Authorization') or ''
    if not auth.lower().startswith('bearer '):
        return None
    token = auth.split(' ', 1)[1].strip()
    if not token:
        return None
    row = c.execute('select s.created_at as session_created_at, u.* from sessions s join users u on u.id=s.user_id where s.token=?', (token,)).fetchone()
    if not row:
        return None
    if SESSION_TTL_SECONDS and int(time.time()) - int(row['session_created_at']) > SESSION_TTL_SECONDS:
        c.execute('delete from sessions where token=?', (token,))
        return None
    return row


def get_profile(c, user_id):
    row = c.execute('select data from rows where table_name=? and id=?', ('profiles', str(user_id))).fetchone()
    if not row:
        return None
    try:
        return json.loads(row['data'])
    except Exception:
        return None


# Keep directory lookups and access checks inside the small expression index.
_PROFILE_META = """select id, json_extract(data,'$.status') as status,
                       json_extract(data,'$.is_admin') as is_admin,
                       json_extract(data,'$.hidden_items') as hidden,
                       json_extract(data,'$.username') as username,
                       json_extract(data,'$.tag') as tag,
                       length(json_extract(data,'$.avatar_url')) > 0 as has_avatar
                from rows indexed by profile_access_idx
                where table_name='profiles' and json_valid(data)"""


def profile_access(c, uid):
    return c.execute(_PROFILE_META + ' and id=?', (uid,)).fetchone()


def hidden_keys(access):
    if not access or not isinstance(access['hidden'], str):
        return set()
    try:
        keys = json.loads(access['hidden'])
    except ValueError:
        return set()
    return {str(k) for k in keys} if isinstance(keys, list) else set()


def hidden_after_change(keys, change):
    """Apply one item to the latest stored preferences inside the write transaction."""
    if not isinstance(change, dict) or not isinstance(change.get('hidden'), bool):
        return None
    key = change.get('key')
    if not isinstance(key, str) or not re.fullmatch(r'(?:(?:movie|tv):[0-9]+|m:[^\s]{1,512})', key):
        return None
    kind, title = key.split(':', 1)
    if kind != 'm' and title in keys:
        # A legacy bare id hid both. Revealing one must not reveal the other.
        keys.remove(title)
        keys.update(('movie:' + title, 'tv:' + title))
    if change['hidden']:
        keys.add(key)
    else:
        keys.discard(key)
    return sorted(keys)


def session_response(c, row, token, body):
    user = public_user(row)
    session = {'access_token': token, 'user': user}
    # Only the authenticated account can supply the profile for this session.
    if body.get('include_profile') is True:
        session['batch_reads'] = True
        profile = get_profile(c, user['id'])
        if profile is not None and profile.get('id') == user['id']:
            images = []
            for field in ('avatar_url', 'cover_url'):
                value = profile.get(field)
                if isinstance(value, str) and value.startswith('data:'):
                    images.append(field)
                    del profile[field]
            session.update(profile=profile, deferred_images=images)
    return {'session': session, 'user': user}


_rate_lock = threading.Lock()
_rate_hits = {}


def rate_limited(key, limit=None, window=None):
    limit = limit or AUTH_RATE_LIMIT
    window = window or AUTH_RATE_WINDOW
    now = time.time()
    with _rate_lock:
        hits = [t for t in _rate_hits.get(key, []) if now - t < window]
        if len(hits) >= limit:
            _rate_hits[key] = hits
            return True
        hits.append(now)
        _rate_hits[key] = hits
        return False


def load_rows(c, table, ids=None):
    where, args = 'table_name=?', [table]
    if ids is not None and len(ids) < 900:
        if not ids:
            return []
        where += ' and id in (' + ','.join('?' for _ in ids) + ')'
        args.extend(str(value) for value in ids)
    out = []
    for r in c.execute('select id,data from rows where ' + where, args):
        try:
            item = json.loads(r['data'])
        except ValueError:
            item = {}
        item['id'] = r['id']
        out.append(item)
    return out


def matching_rows(c, table, body):
    # Use the (table_name, id) index before parsing long profile images.
    ids = None
    for f in body.get('filters') or []:
        if f.get('key') == 'id':
            if f.get('op') == 'eq':
                ids = [f.get('value')]
            elif f.get('op') == 'in' and isinstance(f.get('value'), list):
                ids = f['value']
    return load_rows(c, table, ids)


def query_rows(c, table, body):
    return apply_query(matching_rows(c, table, body), body)


def match_filter(row, f):
    op = f.get('op')
    key = f.get('key')
    val = f.get('value')
    cur = row.get(key)
    if op == 'eq':
        return str(cur) == str(val)
    if op == 'neq':
        return str(cur) != str(val)
    if op in ('like', 'ilike'):
        pattern = str(val).replace('%', '').lower()
        return pattern in str(cur or '').lower()
    if op == 'is':
        if val is None or str(val).lower() == 'null':
            return cur is None
        if str(val).lower() in ('true', 'false'):
            return bool(cur) == (str(val).lower() == 'true')
        return str(cur) == str(val)
    if op == 'in':
        vals = val if isinstance(val, list) else [v.strip() for v in str(val).strip('()').split(',')]
        return str(cur) in [str(v) for v in vals]
    if op in ('gt', 'gte', 'lt', 'lte'):
        try:
            a, b = float(cur), float(val)
        except (TypeError, ValueError):
            a, b = str(cur or ''), str(val or '')
        return {'gt': a > b, 'gte': a >= b, 'lt': a < b, 'lte': a <= b}[op]
    # An unknown operator MUST fail loudly: silently matching everything would
    # turn "delete these rows" into "delete all rows".
    raise ValueError(f'Unsupported filter operator: {op!r}')


def apply_query(rows, q):
    return page_rows(filter_rows(rows, q), q)


def filter_rows(rows, q):
    filters = q.get('filters') or []
    or_filters = q.get('orFilters') or []
    for f in filters:
        rows = [r for r in rows if match_filter(r, f)]
    if or_filters:
        rows = [r for r in rows if any(match_filter(r, f) for f in or_filters)]
    return rows


def page_rows(rows, q):
    order = q.get('order')
    if order and order.get('key'):
        key = order['key']
        rows.sort(key=lambda r: (r.get(key) is None, str(r.get(key) or '')), reverse=not order.get('ascending', True))
    count = len(rows)
    start = q.get('offset')
    end = q.get('end')
    limit = q.get('limit')
    if start is not None or end is not None:
        s = int(start or 0)
        e = int(end) + 1 if end is not None else None
        rows = rows[s:e]
    elif limit is not None:
        rows = rows[:int(limit)]
    return rows, count


def upsert_row(c, table, item):
    item = dict(item or {})
    rid = str(item.get('id') or uuid.uuid4())
    item['id'] = rid
    ts = int(time.time())
    if 'created_at' not in item:
        item['created_at'] = now_iso()
    c.execute('''insert into rows(table_name,id,data,created_at,updated_at) values(?,?,?,?,?)
                 on conflict(table_name,id) do update set data=excluded.data, updated_at=excluded.updated_at''',
              (table, rid, json.dumps(item, ensure_ascii=False), ts, ts))
    return item


# --- Embedded selects -------------------------------------------------------
# Supports the PostgREST subset the client actually uses:
#   profiles(f1,f2)          — join profiles via row.user_id
#   alias:user_id(f1,f2)     — join profiles via the named *_id column
#   child_table(count)       — [{count: n}] of child rows (FK from CHILD_FK)
#   child_table(f1,f2)       — list of child rows projected to the fields
_EMBED_RE = re.compile(r'(?:(\w+):)?(\w+)\(([^)]*)\)')


def parse_embeds(select_str):
    embeds = []
    for m in _EMBED_RE.finditer(select_str or ''):
        alias, name, fields = m.group(1), m.group(2), [f.strip() for f in m.group(3).split(',') if f.strip()]
        embeds.append({'alias': alias or name, 'name': name, 'fields': fields})
    return embeds


def add_notice(c, recipient, actor, kind, title, data=None):
    """Only committed actions produce inbox items. No external delivery."""
    if not recipient or not actor or actor['id'] == recipient:
        return
    upsert_row(c, 'notifications', {
        'user_id': recipient, 'type': kind, 'title': title,
        'body': str(actor['username'] or 'Пользователь')[:64],
        'data': data or {}, 'is_read': False,
    })


def expand_embeds(c, rows, select_str, table, uid):
    embeds = parse_embeds(select_str)
    if not embeds or not rows:
        return rows
    profile_cache = {}

    def profile_by_id(pid, fields):
        key = (str(pid), 'avatar_url' in fields)
        if key not in profile_cache:
            profile = get_profile(c, key[0]) if key[1] else profile_access(c, key[0])
            if profile:
                profile = dict(profile)
                if key[1]:
                    profile['has_avatar'] = bool(profile.get('avatar_url'))
            profile_cache[key] = profile
        return profile_cache[key]

    for e in embeds:
        name, alias, fields = e['name'], e['alias'], e['fields']
        if name.endswith('_id') or name == 'profiles':
            col = name if name.endswith('_id') else 'user_id'
            for r in rows:
                p = profile_by_id(r.get(col), fields) if r.get(col) is not None else None
                r[alias] = {f: p.get(f) for f in fields if f in PUBLIC_PROFILE} if p else None
        elif name in CHILD_FK and CHILD_FK[name][0] == table:
            fk = CHILD_FK[name][1]
            children = {}
            for child in load_rows(c, name):
                if name == 'review_comments' or child.get('user_id') == uid:
                    children.setdefault(str(child.get(fk)), []).append(child)
            for r in rows:
                mine = children.get(str(r.get('id')), [])
                if fields == ['count']:
                    r[alias] = [{'count': len(mine)}]
                else:
                    r[alias] = [{f: ch.get(f) for f in fields} for ch in mine]
    return rows


# --- /api/query with per-table authorization --------------------------------

def _owned(row, rule, uid):
    cols = (rule['owner'],) + tuple(rule.get('also_owner', ()))
    return any(str(row.get(col)) == str(uid) for col in cols)


def _sanitize_new_profile(item, user):
    """Non-admins can only create their own profile; approval flags are server-decided."""
    email = (user['email'] or '').strip().lower()
    item['id'] = str(user['id'])
    item['email'] = email
    item['is_admin'] = is_admin_email(email)
    item['status'] = default_status(email)
    return item


DIRECTORY_FIELDS = ('id', 'username', 'tag', 'has_avatar')
PUBLIC_PROFILE = DIRECTORY_FIELDS + ('avatar_url',)


def friend_ids(c, uid):
    return {r['friend_id'] if r['user_id'] == uid else r['user_id']
            for r in load_rows(c, 'friendships')
            if r.get('status') == 'accepted' and uid in (r.get('user_id'), r.get('friend_id'))}


def visible_rows(c, table, rows, uid, admin, approved):
    """Hide private rows before computing counts or slicing pages."""
    rule = TABLE_RULES[table]
    if table == 'profiles':
        friends = friend_ids(c, uid) if approved and any(r['id'] != uid for r in rows) else set()
        visible = []
        for r in rows:
            r.setdefault('has_avatar', bool(r.get('avatar_url')))
            if r['id'] == uid:
                visible.append(r)
                continue
            if not approved or (not admin and r.get('status') not in (None, 'approved')):
                continue
            fields = PUBLIC_PROFILE
            if admin:
                fields += ('email', 'status', 'is_admin', 'created_at')
            profile = {k: r.get(k) for k in fields}
            if r['id'] in friends:
                profile['cover_url'] = r.get('cover_url')
                hidden = r.get('hidden_items') or []
                profile['manga_reading'] = [m for m in (r.get('manga_reading') or [])
                                            if isinstance(m, dict) and 'm:' + str(m.get('dir')) not in hidden]
            visible.append(profile)
        return visible
    if table == 'curated_lists' and not admin:
        return [r for r in rows if r.get('is_active')]
    if table == 'watch_progress':
        own = [r for r in rows if _owned(r, rule, uid)]
        # Recover the most recently watched type for records made before
        # movies and series were keyed separately. Do not rewrite legacy data.
        if any(not r.get('media_type') for r in own):
            history = [r for r in load_rows(c, 'history') if r.get('user_id') == uid]
            history.sort(key=lambda r: r.get('watched_at') or '')
            kinds = {str(r.get('item_id')): r.get('media_type') for r in history}
            for r in own:
                if not r.get('media_type'):
                    r['media_type'] = kinds.get(str(r.get('item_id'))) or 'movie'
        return own
    if table == 'review_comments':
        parent_ids = {str(row.get('review_id')) for row in rows}
        parents = load_rows(c, 'reviews', parent_ids)
        readable = {r['id'] for r in visible_rows(c, 'reviews', parents, uid, admin, approved)}
        return [r for r in rows if str(r.get('review_id')) in readable]
    if table in ('friendships', 'notifications', 'user_library', 'user_collections', 'watchlist',
                 'review_reactions', 'review_comment_likes'):
        return [r for r in rows if _owned(r, rule, uid)]
    if table in ('history', 'favorites', 'reviews'):
        friends = friend_ids(c, uid) if table != 'reviews' else None
        visible, hidden = [], {}
        for r in rows:
            owner = r.get('user_id')
            if owner == uid:
                visible.append(r)
            elif owner and (friends is None or owner in friends):
                if owner not in hidden:
                    hidden[owner] = hidden_keys(profile_access(c, owner))
                title = str(r.get('movie_id') or r.get('item_id'))
                key = ('tv:' if r.get('media_type') == 'tv' else 'movie:') + title
                if title not in hidden[owner] and key not in hidden[owner]:
                    visible.append(r)
        return visible
    return rows


def with_votes(c, table, rows, uid):
    """Derive totals from one vote per account and only disclose the viewer's vote."""
    if not rows or table not in ('reviews', 'review_comments'):
        return
    source = 'review_reactions' if table == 'reviews' else 'review_comment_likes'
    fk = CHILD_FK[source][1]
    votes = {r['id']: {} for r in rows}
    for vote in load_rows(c, source):
        key = str(vote.get(fk))
        if key in votes:
            votes[key][str(vote.get('user_id'))] = vote.get('type') if table == 'reviews' else 'like'
    for row in rows:
        choices = votes[row['id']]
        row['my_reaction'] = choices.get(uid)
        row['likes_count'] = sum(value == 'like' for value in choices.values())


def project(c, rows, body, uid):
    """Respect explicit field lists and avoid sending discarded image data."""
    if body.get('head'):
        return []
    select = body.get('select') or '*'
    with_votes(c, body['table'], rows, uid)
    result = expand_embeds(c, rows, select, body['table'], uid)
    fields = [s.strip() for s in _EMBED_RE.sub('', select).split(',') if s.strip()]
    if '*' in fields:
        return result
    fields.extend(e['alias'] for e in parse_embeds(select))
    return [{k: row[k] for k in fields if k in row} for row in result]


def handle_query(c, user, body):
    """Write checks and the resulting writes share one SQLite transaction."""
    table = body.get('table')
    action = body.get('action') or 'select'
    if action == 'read_many':
        queries = body.get('queries')
        if not isinstance(queries, list) or not 1 <= len(queries) <= 12:
            return 400, {'error': 'Invalid read group'}
        results = []
        for query in queries:
            if (not isinstance(query, dict) or query.get('action') != 'select'
                    or not isinstance(query.get('table'), str) or query['table'] == 'profiles'):
                return 400, {'error': 'Only list reads are supported'}
            status, part = handle_query(c, user, query)
            results.append(part if status == 200 else {'error': part['error'], 'status': status})
        return 200, {'data': results}
    if not isinstance(table, str) or table not in TABLE_RULES:
        return 400, {'error': 'Unknown table'}
    if action == 'select':
        return run_query(c, user, body, table, action)
    if not c.in_transaction:
        c.execute('begin immediate')
    c.execute('savepoint changes')
    try:
        status, result = run_query(c, user, body, table, action)
        if status >= 400:
            c.execute('rollback to changes')
        return status, result
    except Exception:
        c.execute('rollback to changes')
        raise
    finally:
        c.execute('release changes')


def run_query(c, user, body, table, action):
    uid = str(user['id'])
    rule = TABLE_RULES[table]
    access = profile_access(c, uid)
    admin = is_admin_email(user['email']) or bool(access and access['is_admin'] == 1)
    approved = admin or (access is not None and
                         (not WHITELIST_ENABLED or access['status'] in (None, 'approved')))
    if not approved and table != 'profiles':
        return 403, {'error': 'Approval required'}

    if action == 'select':
        if table == 'profiles':
            own = any(f.get('op') == 'eq' and f.get('key') == 'id' and f.get('value') == uid
                      for f in body.get('filters') or [])
            selection = {field.strip() for field in (body.get('select') or '*').split(',')}
            if selection.issubset(DIRECTORY_FIELDS):
                people = [dict(row) for row in c.execute(_PROFILE_META)]
                rows = visible_rows(c, table, people, uid, admin, approved)
            elif own:
                profile = get_profile(c, uid)
                rows = [profile] if profile else []
            else:
                rows = visible_rows(c, table, matching_rows(c, table, body), uid, admin, approved)
            rows = filter_rows(rows, body)
        else:
            rows = filter_rows(matching_rows(c, table, body), body)
            rows = visible_rows(c, table, rows, uid, admin, approved)
        rows, count = page_rows(rows, body)
        return 200, {'data': project(c, rows, body, uid), 'count': count}

    if rule.get('admin_write') and not admin:
        return 403, {'error': 'Admin only'}

    if action in ('insert', 'upsert'):
        if table == 'notifications':
            return 403, {'error': 'Only the server can create notifications'}
        values = body.get('values') if isinstance(body.get('values'), list) else [body.get('values')]
        conflict = [k.strip() for k in (body.get('onConflict') or '').split(',') if k.strip()]
        saved = []
        for item in values:
            if not isinstance(item, dict):
                return 400, {'error': 'Invalid row'}
            item = dict(item)
            if table == 'profiles':
                if access or len(values) != 1:
                    return 409, {'error': 'Profile already exists'}
                item = _sanitize_new_profile(item, user)
            else:
                item.setdefault(rule['owner'], uid)
                if str(item.get(rule['owner'])) != uid:
                    return 403, {'error': 'Forbidden: not your row'}
                if item.get('id') and load_rows(c, table, [item['id']]):
                    return 409, {'error': 'Row already exists'}
            if table in CHILD_FK:
                parent, fk = CHILD_FK[table]
                target = load_rows(c, parent, [item.get(fk)])
                if not visible_rows(c, parent, target, uid, admin, approved):
                    return 404, {'error': 'Review or comment unavailable'}
                if table == 'review_reactions' and item.get('type') not in ('like', 'dislike'):
                    return 400, {'error': 'Invalid reaction'}
                if table != 'review_comments':
                    action, conflict = 'upsert', ['user_id', fk]
            if table == 'friendships':
                peer = item.get('friend_id')
                target = profile_access(c, peer) if isinstance(peer, str) and peer != uid else None
                if target is None or target['status'] not in (None, 'approved'):
                    return 400, {'error': 'Invalid friend'}
                if any({r.get('user_id'), r.get('friend_id')} == {peer, uid} for r in load_rows(c, table)):
                    return 409, {'error': 'Friendship already exists'}
                item['status'] = 'pending'
            elif action == 'upsert' and conflict and table != 'profiles':
                if rule['owner'] not in conflict or any(item.get(k) is None for k in conflict):
                    return 400, {'error': 'Invalid conflict key'}
                found = next((r for r in load_rows(c, table)
                              if all(str(r.get(k)) == str(item[k]) for k in conflict)), None)
                if found:
                    if not _owned(found, rule, uid):
                        return 403, {'error': 'Forbidden: not your row'}
                    item = {**found, **item, 'id': found['id']}
            saved.append(upsert_row(c, table, item))
            if table == 'friendships':
                add_notice(c, peer, access, 'friend_request', 'Новая заявка в друзья')
            elif table == 'review_comments' and action == 'insert':
                review = target[0]
                add_notice(c, review.get('user_id'), access, 'review_comment', 'Ответ на ваш отзыв', {
                    'movie_id': review.get('movie_id'), 'media_type': review.get('media_type'),
                })
        return 200, {'data': project(c, saved, body, uid), 'count': len(saved)}

    if action in ('update', 'delete'):
        rows, _ = query_rows(c, table, body)
        moderator = admin and table in ('profiles', 'curated_lists')
        if not moderator and any(not _owned(r, rule, uid) for r in rows):
            return 403, {'error': 'Forbidden: not your row'}
        if action == 'delete':
            if table == 'profiles':
                return 403, {'error': 'Profile deletion unavailable'}
            c.executemany('delete from rows where table_name=? and id=?', [(table, r['id']) for r in rows])
            return 200, {'data': project(c, rows, body, uid), 'count': len(rows)}

        patch = dict(body.get('values') or {})
        patch.pop('id', None)
        patch.pop(rule['owner'], None)
        if table == 'notifications' and patch != {'is_read': True}:
            return 400, {'error': 'Only read state may be changed'}
        if table == 'profiles' and 'hidden_change' in patch:
            if len(rows) != 1 or rows[0]['id'] != uid or len(patch) != 1:
                return 400, {'error': 'Expected one visibility change for your profile'}
            keys = hidden_after_change(hidden_keys(access), patch['hidden_change'])
            if keys is None:
                return 400, {'error': 'Invalid visibility change'}
            patch = {'hidden_items': keys}
        if table in CHILD_FK:
            patch.pop(CHILD_FK[table][1], None)
        if table == 'friendships':
            if (patch != {'status': 'accepted'} or
                    any(r.get('friend_id') != uid or r.get('status') not in (None, 'pending') for r in rows)):
                return 403, {'error': 'Only the recipient can accept a request'}
        if not admin:
            for key in rule.get('protected', ()):
                patch.pop(key, None)
        elif table == 'profiles':
            patch.pop('email', None)
            if any(r['id'] != uid for r in rows):
                patch = {k: v for k, v in patch.items() if k == 'status'}
        updated = [upsert_row(c, table, {**r, **patch}) for r in rows]
        if table == 'friendships':
            for row in updated:
                add_notice(c, row['user_id'], access, 'friend_accepted', 'Заявка в друзья принята')
        if table == 'profiles':
            updated = visible_rows(c, table, updated, uid, admin, approved)
        return 200, {'data': project(c, updated, body, uid), 'count': len(updated)}

    return 400, {'error': 'Invalid action'}


REZKA_PUBLIC = 'https://hdrezka.asia'
REZKA_MIRRORS = [s.strip().rstrip('/') for s in os.environ.get(
    'HDREZKA_MIRRORS', f'https://hd-rezka.one,{REZKA_PUBLIC}').split(',') if s.strip()]
_rezka_retry_at = 0
REZKA_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'
_active_rezka_mirror = ''


def fetch_text(url, referer=None):
    headers = {'User-Agent': REZKA_UA, 'Accept-Language': 'ru,en;q=0.8'}
    if referer:
        headers['Referer'] = referer
    req = Request(url, headers=headers)
    with urlopen(req, timeout=5) as r:
        return r.read(2 * 1024 * 1024).decode('utf-8', 'ignore')


def rezka_fetch(path):
    global _active_rezka_mirror
    mirrors = list(dict.fromkeys([_active_rezka_mirror, *REZKA_MIRRORS]))
    for m in filter(None, mirrors):
        if m == REZKA_PUBLIC:
            continue
        try:
            html = fetch_text(m.rstrip('/') + path)
            _active_rezka_mirror = m
            return html, m
        except HTTPError as err:
            err.close()
        except OSError:
            continue
    _active_rezka_mirror = ''
    raise RuntimeError('Зеркала HDRezka не отвечают. Попробуйте позже или выберите другой источник.')


def rezka_search(query):
    html, mirror = rezka_fetch(f'/index.php?do=search&subaction=search&titleonly=3&story={quote(query)}')
    items = []
    # Only result cards: the page also links to unrelated sidebar recommendations.
    for match in re.finditer(r'<a\b(?=[^>]*class=["\'][^"\']*\bposter\s)[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', html, re.I | re.S):
        url, chunk = match.groups()
        title = re.search(r'<h3[^>]*class=["\'][^"\']*poster__title[^"\']*["\'][^>]*>(.*?)</h3>', chunk, re.I | re.S)
        year = re.search(r'poster__meta[^>]*>\s*((?:19|20)\d{2})', chunk)
        if title:
            items.append({'url': urljoin(mirror + '/', unescape(url)),
                          'title': unescape(re.sub(r'<[^>]+>', '', title.group(1))).strip(),
                          'year': year.group(1) if year else '', 'isSeries': '/serialy/' in url})
    if items:
        return [item for item in items if match_title(item['title']) == match_title(query)]
    for chunk in html.split('class="postItem"')[1:]:
        m = re.search(r'data-link="([^"]+)"', chunk) or re.search(r'href="(https?://[^"]+/\d+-[^"]+\.html)"', chunk)
        if not m:
            continue
        entity = (re.search(r'class="entity">\s*([^<]+)', chunk) or ['', ''])[1]
        year = (re.search(r'[>\s(]((?:19|20)\d{2})[<\s)]', chunk) or ['', ''])[1]
        items.append({'url': m.group(1), 'isSeries': bool(re.search(r'сериал|серии', entity, re.I)), 'year': year})
    return items


def rezka_resolve(title, year='', typ=''):
    items = rezka_search(title)
    if not items:
        return None, None
    pick = pick_title(items, year, typ)
    if not pick:
        return None, None
    page = urlparse(pick['url'])
    html, mirror = rezka_fetch(page.path + (f'?{page.query}' if page.query else ''))
    m = (re.search(r'<iframe\b(?=[^>]*\bid=["\']film_main["\'])[^>]*(?:data-src|src)=["\']((?:https?:)?//[^"\']+)', html, re.I)
         or re.search(r'<iframe[^>]+src="((?:https?:)?//[^"]*(?:cinemar|/embed/|cdnvideo|voidboost|hdvb|collaps|player)[^"]*)"', html, re.I))
    if not m:
        return None, pick
    embed = urljoin(mirror + '/', unescape(m.group(1)))
    return (embed, pick) if urlparse(embed).scheme == 'https' else (None, pick)


def match_title(text):
    return re.sub(r'\W+', '', text.casefold().replace('ё', 'е'))


def pick_title(items, year, typ):
    # A similarly named remake or film is not a substitute for a series.
    return next((i for i in items if (not year or str(i.get('year')) == str(year))
                 and (not typ or bool(i.get('isSeries')) == (typ == 'tv'))), None)


def public_rezka_search(title):
    html = fetch_text(f'{REZKA_PUBLIC}/search/?q={quote(title)}')
    results = []
    for path, name in re.findall(r'<h2>\s*<a href="(/(?:serialy|filmy)/[\w-]+-(?:19|20)\d{2})">([^<]+)</a>\s*</h2>', html):
        name = re.sub(r'\s*\((?:(?:19|20)\d{2}|\d+(?:-\d+)? сезон)\)\s*$', '', unescape(name)).strip()
        if match_title(name) != match_title(title):
            continue
        results.append({'url': REZKA_PUBLIC + path, 'title': name, 'year': path[-4:],
                        'isSeries': path.startswith('/serialy/')})
    return results


def public_rezka_frame(item):
    # Use only the dedicated player URL declared by the matching page.
    page = fetch_text(item['url'])
    og = re.search(r'property="og:video:iframe"\s+content="([^"]+)"', page)
    expected = item['url'] + '?embed=player'
    return expected if og and unescape(og.group(1)) == expected else None


@lru_cache(maxsize=128)
def lookup_rezka(title, year, typ, search_only, minute):
    # Cache only the public, title-specific answer for this minute. Errors are
    # not cached. The original DLE and public player use different URL formats.
    global _rezka_retry_at
    has_public = REZKA_PUBLIC in REZKA_MIRRORS
    if not has_public or time.monotonic() >= _rezka_retry_at:
        try:
            if search_only:
                results = rezka_search(title)
                if results or not has_public:
                    return results
            else:
                embed, item = rezka_resolve(title, year, typ)
                if embed or not has_public:
                    return embed, item
        except RuntimeError:
            if not has_public:
                raise
            _rezka_retry_at = time.monotonic() + 90
    try:
        results = public_rezka_search(title)
        if search_only:
            return results
        item = pick_title(results, year, typ)
        return (public_rezka_frame(item), item) if item else (None, None)
    except OSError as err:
        raise RuntimeError('HDRezka временно недоступен. Выберите другой источник.') from err


def rezka_unlabeled_episodes(embed):
    url = urlparse(embed or '')
    if url.scheme != 'https' or url.netloc != 'api.nextembed.ws' or not re.fullmatch(r'/embed/movie/\d+', url.path):
        return []
    try:
        html = fetch_text(embed, referer='https://mi-yomi.github.io/')
        start = re.search(r'\bseasons\s*:\s*(\[)', html)
        if not start:
            return []
        seasons, _ = json.JSONDecoder().raw_decode(html[start.start(1):])
        return [{'season': int(season['season']), 'episode': int(episode['episode'])}
                for season in seasons for episode in season.get('episodes', [])
                if any(isinstance(name, str) and re.fullmatch(r'(?:rus?|eng?)\d+', name, re.I)
                       for name in episode.get('audio', {}).get('names', []))]
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        # Metadata inspection must not stop an otherwise playable source.
        return []


class Handler(BaseHTTPRequestHandler):
    server_version = 'HADESLocalAPI/1.1'

    def log_message(self, fmt, *args):
        print('%s - - [%s] %s' % (self.client_address[0], self.log_date_time_string(), fmt % args), flush=True)

    def _client_ip(self):
        fwd = self.headers.get('X-Forwarded-For') or ''
        return fwd.split(',')[0].strip() or self.client_address[0]

    def _origin(self):
        origin = self.headers.get('Origin')
        if origin in ALLOWED_ORIGINS:
            return origin
        return 'https://mi-yomi.github.io'

    def _send(self, status=200, payload=None):
        data = b'' if status == 204 else json.dumps(payload if payload is not None else {}, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', self._origin())
        self.send_header('Access-Control-Allow-Credentials', 'false')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Cache-Control', 'no-store')
        if status == 204:
            self.send_header('Access-Control-Max-Age', '600')
        else:
            self.send_header('Content-Length', str(len(data)))
        try:
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Navigation can cancel a request after its transaction committed.
            # The client is already gone. Sending a second response would fail too.
            self.close_connection = True

    def _read_json(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0:
            return {}
        return json.loads(self.rfile.read(n).decode('utf-8'))

    def do_OPTIONS(self):
        self._send(204)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == '/api/health':
            self._send(200, {'ok': True, 'service': 'hades-local-api'})
            return
        if path == '/api/auth/google/start':
            if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
                self._send(503, {'error': 'Google OAuth is not configured: GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are missing.'})
                return
            q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
            state = make_oauth_state(q.get('redirect_to') or 'https://mi-yomi.github.io/')
            redirect_response(self, google_auth_url(state))
            return
        if path == '/api/auth/google/callback':
            q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
            try:
                payload = verify_oauth_state(q.get('state') or '')
                redirect_to = payload.get('redirect_to') or 'https://mi-yomi.github.io/'
                if q.get('error'):
                    redirect_response(self, f'{redirect_to}?auth_error={quote(q.get("error"))}')
                    return
                tokens = google_exchange_code(q.get('code') or '')
                info = google_userinfo(tokens.get('access_token') or '')
                with closing(db()) as c, c:
                    user = get_or_create_google_user(c, info)
                    session_token = make_session(c, user['id'])
                sep = '&' if '?' in redirect_to else '?'
                redirect_response(self, f'{redirect_to}{sep}auth_token={quote(session_token)}')
                return
            except Exception as e:
                target = 'https://mi-yomi.github.io/'
                try:
                    target = verify_oauth_state(q.get('state') or '').get('redirect_to') or target
                except Exception:
                    pass
                sep = '&' if '?' in target else '?'
                redirect_response(self, f'{target}{sep}auth_error={quote(str(e))}')
                return
        if path == '/api/hdrezka':
            try:
                q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
                action = q.get('action')
                title = (q.get('title') or q.get('q') or '').strip()
                year, typ = q.get('year', ''), q.get('type', '')
                if not title or len(title) > 200 or typ not in ('', 'movie', 'tv') or (year and not re.fullmatch(r'\d{4}', year)):
                    self._send(400, {'ok': False, 'error': 'Проверьте название, год и тип фильма.'})
                    return
                answer = lookup_rezka(title, year, typ, action == 'search', int(time.time() // 60))
                if action == 'search':
                    self._send(200, {'ok': True, 'results': answer})
                    return
                embed, picked = answer
                if action == 'resolve':
                    missing = rezka_unlabeled_episodes(embed) if embed and picked and picked.get('isSeries') else []
                    self._send(200, {'ok': bool(embed), 'embed': embed, 'picked': picked,
                                     'verification': bool(embed and embed.startswith(REZKA_PUBLIC + '/')),
                                     'unlabeledEpisodes': missing})
                    return
                if embed:
                    self.send_response(302)
                    self.send_header('Location', embed)
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.end_headers()
                    return
                html = f'<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000;color:#bbb;font:14px system-ui;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center">HDRezka не найдено: {escape(title)}</body>'.encode('utf-8')
                self.send_response(200); self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Content-Length', str(len(html))); self.end_headers(); self.wfile.write(html)
                return
            except RuntimeError as e:
                self._send(502, {'ok': False, 'error': str(e)})
                return
            except Exception:
                print(traceback.format_exc(), flush=True)
                self._send(500, {'ok': False, 'error': 'Internal server error'})
                return
        self._send(404, {'error': 'not found'})

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            telegram = path in ('/api/auth/telegram/start', '/api/auth/telegram', '/api/auth/telegram/unlink')
            if telegram and int(self.headers.get('Content-Length') or 0) > 20000:
                self._send(413, {'error': 'Запрос слишком большой.'})
                return
            if telegram or path in ('/api/auth/signup', '/api/auth/signin', '/api/auth/firebase'):
                if rate_limited(f'{path}:{self._client_ip()}'):
                    self._send(429, {'error': 'Слишком много попыток. Подожди несколько минут.'})
                    return
            body = self._read_json()
            with closing(db()) as c, c:
                if path == '/api/auth/telegram/unlink':
                    self._send(*unlink_telegram(c, self.headers, body))
                    return
                if telegram:
                    self._send(*telegram_auth(c, self.headers, body, path.endswith('/start')))
                    return

                if path == '/api/auth/signup':
                    email = (body.get('email') or '').strip().lower()
                    password = body.get('password') or ''
                    if '@' not in email or len(password) < 6:
                        self._send(400, {'error': 'Email или пароль некорректны (минимум 6 символов).'})
                        return
                    if c.execute('select 1 from users where email=?', (email,)).fetchone():
                        self._send(409, {'error': 'Пользователь уже существует.'})
                        return
                    user_id = str(uuid.uuid4())
                    created = now_iso()
                    c.execute('insert into users(id,email,password_hash,created_at) values(?,?,?,?)', (user_id, email, hash_password(password), created))
                    profile = {
                        'id': user_id, 'email': email, 'username': email.split('@')[0], 'tag': str(secrets.randbelow(9000)+1000),
                        'status': default_status(email), 'is_admin': is_admin_email(email), 'created_at': created,
                    }
                    upsert_row(c, 'profiles', profile)
                    # The browser can send the next request as soon as it gets the response.
                    c.commit()
                    self._send(200, {'user': {'id': user_id, 'email': email}})
                    return

                if path == '/api/auth/signin':
                    email = (body.get('email') or '').strip().lower()
                    password = body.get('password') or ''
                    row = c.execute('select * from users where email=?', (email,)).fetchone()
                    if not row or not verify_password(password, row['password_hash']):
                        self._send(401, {'error': 'Неверный email или пароль.'})
                        return
                    token = make_session(c, row['id'])
                    c.commit()
                    self._send(200, session_response(c, row, token, body))
                    return

                if path == '/api/auth/session':
                    row = get_auth_user(c, self.headers)
                    if not row:
                        self._send(200, {'session': None})
                        return
                    token = (self.headers.get('authorization') or '').split(' ', 1)[1]
                    self._send(200, session_response(c, row, token.strip(), body))
                    return

                if path == '/api/auth/signout':
                    auth = self.headers.get('authorization') or ''
                    if auth.lower().startswith('bearer '):
                        c.execute('delete from sessions where token=?', (auth.split(' ', 1)[1].strip(),))
                        c.commit()
                    self._send(200, {'ok': True})
                    return

                if path == '/api/auth/firebase':
                    claims = verify_firebase_id_token(body.get('idToken') or '')
                    row = get_or_create_firebase_user(c, claims)
                    token = make_session(c, row['id'])
                    c.commit()
                    self._send(200, session_response(c, row, token, body))
                    return

                if path == '/api/query':
                    user = get_auth_user(c, self.headers)
                    if not user:
                        self._send(401, {'error': 'Unauthorized'})
                        return
                    status, payload = handle_query(c, user, body)
                    c.commit()
                    self._send(status, payload)
                    return
        except ValueError as e:
            # Malformed input / user-facing config errors — safe to echo
            self._send(400, {'error': str(e)})
            return
        except Exception:
            print(traceback.format_exc(), flush=True)
            self._send(500, {'error': 'Internal server error'})
            return
        self._send(404, {'error': 'not found'})


if __name__ == '__main__':
    init_db()
    host = os.environ.get('HADES_API_HOST', '127.0.0.1')
    port = int(os.environ.get('HADES_API_PORT', '3101'))
    print(f'HADES local API listening on {host}:{port}', flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
