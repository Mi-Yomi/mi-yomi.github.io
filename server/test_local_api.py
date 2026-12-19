#!/usr/bin/env python3
"""Unit tests for the HADES local API (install server/requirements.txt first).

Run: python3 server/test_local_api.py
"""
import importlib.util
import os
import sys
import tempfile
import unittest
import uuid
from unittest.mock import call, patch
from http.client import HTTPMessage
from urllib.error import HTTPError, URLError

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ['HADES_DB_PATH'] = os.path.join(tempfile.mkdtemp(prefix='hades-test-'), 'test.sqlite')
os.environ.setdefault('HADES_ADMIN_EMAIL', 'admin@example.com')

spec = importlib.util.spec_from_file_location('local_api', os.path.join(HERE, 'local-api.py'))
api = importlib.util.module_from_spec(spec)
sys.modules['local_api'] = api
spec.loader.exec_module(api)


def make_user(c, email, admin=False, status='approved'):
    uid = str(uuid.uuid4())
    c.execute('insert into users(id,email,password_hash,created_at) values(?,?,?,?)',
              (uid, email, 'x', api.now_iso()))
    api.upsert_row(c, 'profiles', {
        'id': uid, 'email': email, 'username': email.split('@')[0],
        'tag': '1234', 'is_admin': admin, 'status': status,
    })
    return {'id': uid, 'email': email}


class RezkaTests(unittest.TestCase):
    def setUp(self):
        self.mirrors = patch.object(api, 'REZKA_MIRRORS', ['https://first.example', 'https://second.example'])
        self.active = patch.object(api, '_active_rezka_mirror', 'https://first.example')
        self.mirrors.start()
        self.active.start()
        self.addCleanup(self.mirrors.stop)
        self.addCleanup(self.active.stop)

    def test_failed_cached_mirror_retries_search_on_next_mirror(self):
        html = '<div class="postItem" data-link="https://second.example/films/123-film.html"><span class="entity">фильм</span> (2014)</div>'
        with patch.object(api, 'fetch_text', side_effect=[HTTPError('https://first.example', 502, 'Bad Gateway', {}, None), html]) as fetch:
            items = api.rezka_search('Film')
        self.assertEqual(items[0]['year'], '2014')
        self.assertEqual(api._active_rezka_mirror, 'https://second.example')
        self.assertEqual(fetch.call_args_list, [
            call('https://first.example/index.php?do=search&subaction=search&titleonly=3&story=Film'),
            call('https://second.example/index.php?do=search&subaction=search&titleonly=3&story=Film'),
        ])

    def test_all_failed_mirrors_return_readable_error_and_clear_cache(self):
        with patch.object(api, 'fetch_text', side_effect=URLError('unreachable')) as fetch:
            with self.assertRaisesRegex(RuntimeError, 'Зеркала HDRezka не отвечают'):
                api.rezka_search('Film')
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(api._active_rezka_mirror, '')

    def test_film_page_failure_also_uses_next_mirror(self):
        item = {'url': 'https://first.example/films/123-film.html', 'year': '2014', 'isSeries': False}
        with patch.object(api, 'rezka_search', return_value=[item]), patch.object(api, 'fetch_text', side_effect=[
            URLError('unreachable'), '<iframe src="https://player.example/embed/123?a=1&amp;b=2"></iframe>',
        ]) as fetch:
            embed, picked = api.rezka_resolve('Film', '2014', 'movie')
        self.assertEqual(embed, 'https://player.example/embed/123?a=1&b=2')
        self.assertEqual(picked, item)
        self.assertEqual(fetch.call_args_list, [call('https://first.example/films/123-film.html'), call('https://second.example/films/123-film.html')])

    def test_new_cards_exclude_sidebar_and_description_matches(self):
        html = '''<a href="https://first.example/filmy/999-unrelated.html">Sidebar</a>
        <a class="poster grid-item" href="/filmy/5170-other.html">
          <h3 class="poster__title ws-nowrap">Другой фильм</h3>
          <div class="poster__meta flex-grow-1">2014</div>Интерстеллар
        </a>
        <a class="poster grid-item" href="/filmy/5169-interstellar.html">
          <h3 class="poster__title ws-nowrap">Интерстеллар</h3>
          <div class="poster__meta flex-grow-1">2014</div>
        </a>'''
        with patch.object(api, 'fetch_text', return_value=html):
            items = api.rezka_search('Интерстеллар')
        self.assertEqual(items, [{'url': 'https://first.example/filmy/5169-interstellar.html',
                                 'title': 'Интерстеллар', 'year': '2014', 'isSeries': False}])

    def test_sidebar_links_alone_are_not_search_results(self):
        with patch.object(api, 'fetch_text', return_value='<a href="https://first.example/123-wrong.html">Sidebar</a>'):
            self.assertEqual(api.rezka_search('Missing'), [])

    def test_series_card_is_identified_and_similar_titles_are_excluded(self):
        html = '''<a class="poster grid-item" href="/serialy/17935-mini-episodes.html">
          <h3 class="poster__title ws-nowrap">Во все тяжкие: Мини-эпизоды</h3>
          <div class="poster__meta flex-grow-1">2009</div>
        </a><a class="poster grid-item" href="/serialy/17934-vo-vse-tjazhkie.html">
          <h3 class="poster__title ws-nowrap">Во все тяжкие</h3>
          <div class="poster__meta flex-grow-1">2008</div>
        </a>'''
        with patch.object(api, 'fetch_text', return_value=html):
            items = api.rezka_search('Во все тяжкие')
        self.assertEqual(len(items), 1)
        self.assertTrue(items[0]['isSeries'])
        self.assertEqual(items[0]['year'], '2008')

    def test_main_lazy_player_is_used_instead_of_trailer(self):
        item = {'url': 'https://first.example/films/123-film.html', 'year': '2014', 'isSeries': False}
        html = '''<iframe src="https://player.example/embed/trailer/123"></iframe>
        <iframe id="film_main" data-src="//api.nextembed.ws/embed/movie/180?a=1&amp;b=2"></iframe>'''
        with patch.object(api, 'rezka_search', return_value=[item]), patch.object(api, 'fetch_text', return_value=html):
            embed, _ = api.rezka_resolve('Film', '2014', 'movie')
        self.assertEqual(embed, 'https://api.nextembed.ws/embed/movie/180?a=1&b=2')

    def test_unlabeled_episodes_are_detected_individually(self):
        html = '''<script>const playlist = {seasons: [
          {"season":1,"episodes":[
            {"episode":"1","audio":{"names":["HDRezka Studio","LostFilm","Eng.Original"]}},
            {"episode":"2","audio":{"names":["rus0","eng1"]}},
            {"episode":"3","audio":{"names":["TVShows"]}}
          ]}
        ], other: [1, 2]};</script>'''
        with patch.object(api, 'fetch_text', return_value=html) as fetch:
            missing = api.rezka_unlabeled_episodes('https://api.nextembed.ws/embed/movie/92634')
        self.assertEqual(missing, [{'season': 1, 'episode': 2}])
        fetch.assert_called_once_with('https://api.nextembed.ws/embed/movie/92634', referer='https://mi-yomi.github.io/')

    def test_voiceover_inspection_does_not_fetch_untrusted_hosts_or_paths(self):
        with patch.object(api, 'fetch_text') as fetch:
            for url in ['http://api.nextembed.ws/embed/movie/1', 'https://attacker.example/embed/movie/1',
                        'https://api.nextembed.ws:443/embed/movie/1', 'https://api.nextembed.ws/other']:
                self.assertEqual(api.rezka_unlabeled_episodes(url), [])
        fetch.assert_not_called()

    def test_voiceover_inspection_failure_does_not_block_playback(self):
        with patch.object(api, 'fetch_text', side_effect=URLError('timeout')):
            self.assertEqual(api.rezka_unlabeled_episodes('https://api.nextembed.ws/embed/movie/1'), [])
        for html in ['no playlist', 'seasons: [bad json]', 'seasons: [{"season":1,"episodes":[null]}]']:
            with patch.object(api, 'fetch_text', return_value=html):
                self.assertEqual(api.rezka_unlabeled_episodes('https://api.nextembed.ws/embed/movie/1'), [])


class FilterTests(unittest.TestCase):
    def test_eq_neq_ilike_in(self):
        row = {'name': 'Hades', 'n': 5}
        self.assertTrue(api.match_filter(row, {'op': 'eq', 'key': 'name', 'value': 'Hades'}))
        self.assertTrue(api.match_filter(row, {'op': 'neq', 'key': 'name', 'value': 'Zeus'}))
        self.assertTrue(api.match_filter(row, {'op': 'ilike', 'key': 'name', 'value': '%had%'}))
        self.assertTrue(api.match_filter(row, {'op': 'in', 'key': 'n', 'value': [1, 5]}))
        self.assertTrue(api.match_filter(row, {'op': 'gt', 'key': 'n', 'value': 4}))
        self.assertFalse(api.match_filter(row, {'op': 'gte', 'key': 'n', 'value': 6}))

    def test_unknown_operator_raises(self):
        with self.assertRaises(ValueError):
            api.match_filter({'a': 1}, {'op': 'contains', 'key': 'a', 'value': 1})

    def test_apply_query_order_and_range(self):
        rows = [{'id': str(i), 'v': i} for i in range(10)]
        out, count = api.apply_query(rows, {'order': {'key': 'v', 'ascending': False}, 'offset': 0, 'end': 2})
        self.assertEqual(count, 10)
        self.assertEqual([r['v'] for r in out], [9, 8, 7])


class PasswordTests(unittest.TestCase):
    def test_pbkdf2_roundtrip(self):
        stored = api.hash_password('secret123')
        self.assertTrue(api.verify_password('secret123', stored))
        self.assertFalse(api.verify_password('wrong', stored))


class QueryAuthTests(unittest.TestCase):
    def setUp(self):
        api.init_db()
        self.c = api.db()
        self.c.execute('delete from rows')
        self.c.execute('delete from users')
        self.c.execute('delete from sessions')
        self.alice = make_user(self.c, 'alice@example.com')
        self.bob = make_user(self.c, 'bob@example.com')
        self.admin = make_user(self.c, 'root@example.com', admin=True)

    def tearDown(self):
        self.c.commit()
        self.c.close()

    def q(self, user, **body):
        return api.handle_query(self.c, user, body)

    def test_unknown_table_rejected(self):
        status, payload = self.q(self.alice, table='secrets', action='select')
        self.assertEqual(status, 400)

    def test_cannot_update_others_profile(self):
        status, _ = self.q(self.alice, table='profiles', action='update',
                           values={'username': 'pwned'},
                           filters=[{'op': 'eq', 'key': 'id', 'value': self.bob['id']}])
        self.assertEqual(status, 403)

    def test_cannot_self_grant_admin(self):
        status, payload = self.q(self.alice, table='profiles', action='update',
                                 values={'is_admin': True, 'status': 'approved', 'username': 'alice2'},
                                 filters=[{'op': 'eq', 'key': 'id', 'value': self.alice['id']}])
        self.assertEqual(status, 200)
        profile = api.get_profile(self.c, self.alice['id'])
        self.assertEqual(profile['username'], 'alice2')      # allowed field applied
        self.assertFalse(profile.get('is_admin') is True)    # protected field stripped

    def test_admin_can_moderate_others(self):
        status, _ = self.q(self.admin, table='profiles', action='update',
                           values={'status': 'approved'},
                           filters=[{'op': 'eq', 'key': 'id', 'value': self.bob['id']}])
        self.assertEqual(status, 200)
        self.assertEqual(api.get_profile(self.c, self.bob['id'])['status'], 'approved')

    def test_insert_with_foreign_user_id_rejected(self):
        status, _ = self.q(self.alice, table='reviews', action='insert',
                           values={'user_id': self.bob['id'], 'movie_id': '1', 'text': 'spoof'})
        self.assertEqual(status, 403)

    def test_delete_scoped_to_owner(self):
        self.q(self.alice, table='reviews', action='insert',
               values={'user_id': self.alice['id'], 'movie_id': '1', 'text': 'mine'})
        self.q(self.bob, table='reviews', action='insert',
               values={'user_id': self.bob['id'], 'movie_id': '1', 'text': 'bobs'})
        # unfiltered delete matches bob's row too → forbidden, nothing deleted
        status, _ = self.q(self.alice, table='reviews', action='delete', filters=[])
        self.assertEqual(status, 403)
        rows, count = api.apply_query(api.load_rows(self.c, 'reviews'), {})
        self.assertEqual(count, 2)
        # scoped to own rows → ok
        status, _ = self.q(self.alice, table='reviews', action='delete',
                           filters=[{'op': 'eq', 'key': 'user_id', 'value': self.alice['id']}])
        self.assertEqual(status, 200)

    def test_friend_can_accept_request(self):
        _, payload = self.q(self.alice, table='friendships', action='insert',
                            values={'user_id': self.alice['id'], 'friend_id': self.bob['id'], 'status': 'pending'})
        fid = payload['data'][0]['id']
        status, _ = self.q(self.bob, table='friendships', action='update',
                           values={'status': 'accepted'},
                           filters=[{'op': 'eq', 'key': 'id', 'value': fid}])
        self.assertEqual(status, 200)

    def test_curated_lists_admin_only(self):
        status, _ = self.q(self.alice, table='curated_lists', action='insert',
                           values={'user_id': self.alice['id'], 'title': 'x'})
        self.assertEqual(status, 403)
        status, _ = self.q(self.admin, table='curated_lists', action='insert',
                           values={'user_id': self.admin['id'], 'title': 'x'})
        self.assertEqual(status, 200)

    def test_new_profile_status_is_server_decided(self):
        api.WHITELIST_ENABLED = True
        mallory = {'id': str(uuid.uuid4()), 'email': 'mallory@example.com'}
        self.c.execute('insert into users(id,email,password_hash,created_at) values(?,?,?,?)',
                       (mallory['id'], mallory['email'], 'x', api.now_iso()))
        status, payload = self.q(mallory, table='profiles', action='insert',
                                 values={'id': mallory['id'], 'username': 'mallory',
                                         'status': 'approved', 'is_admin': True})
        self.assertEqual(status, 200)
        saved = payload['data'][0]
        self.assertEqual(saved['status'], 'pending')
        self.assertFalse(saved['is_admin'])

    def test_upsert_conflict_respects_ownership(self):
        self.q(self.alice, table='review_reactions', action='insert',
               values={'user_id': self.alice['id'], 'review_id': 'r1', 'type': 'like'})
        # bob upserting with alice's conflict keys must not steal her row
        status, _ = self.q(self.bob, table='review_reactions', action='upsert',
                           values={'user_id': self.alice['id'], 'review_id': 'r1', 'type': 'dislike'},
                           onConflict='user_id,review_id')
        self.assertEqual(status, 403)

    def test_select_embeds_profiles_and_counts(self):
        _, payload = self.q(self.alice, table='reviews', action='insert',
                            values={'user_id': self.alice['id'], 'movie_id': '42', 'text': 'good'})
        review_id = payload['data'][0]['id']
        self.q(self.bob, table='review_comments', action='insert',
               values={'user_id': self.bob['id'], 'review_id': review_id, 'text': 'agree'})
        status, payload = self.q(self.bob, table='reviews', action='select',
                                 select='*, profiles(username, tag, avatar_url), review_comments(count)',
                                 filters=[{'op': 'eq', 'key': 'movie_id', 'value': '42'}])
        self.assertEqual(status, 200)
        row = payload['data'][0]
        self.assertEqual(row['profiles']['username'], 'alice')
        self.assertEqual(row['review_comments'], [{'count': 1}])

    def test_select_embed_alias_join(self):
        _, payload = self.q(self.alice, table='friendships', action='insert',
                            values={'user_id': self.alice['id'], 'friend_id': self.bob['id'], 'status': 'accepted'})
        status, payload = self.q(self.alice, table='friendships', action='select',
                                 select='*, friend:friend_id(id, username, tag, avatar_url), user:user_id(id, username, tag, avatar_url)',
                                 filters=[{'op': 'eq', 'key': 'status', 'value': 'accepted'}])
        self.assertEqual(status, 200)
        row = payload['data'][0]
        self.assertEqual(row['friend']['username'], 'bob')
        self.assertEqual(row['user']['username'], 'alice')


class SessionTests(unittest.TestCase):
    def setUp(self):
        api.init_db()
        self.c = api.db()
        self.c.execute('delete from users')
        self.c.execute('delete from sessions')
        self.user = make_user(self.c, 'sess@example.com')

    def tearDown(self):
        self.c.commit()
        self.c.close()

    def test_valid_session_resolves(self):
        token = api.make_session(self.c, self.user['id'])
        row = api.get_auth_user(self.c, {'authorization': f'Bearer {token}'})
        self.assertEqual(row['id'], self.user['id'])

    def test_auth_writes_are_visible_before_sending_http_success(self):
        handler = object.__new__(api.Handler)
        handler.headers = HTTPMessage()
        handler.client_address = ('127.0.0.1', 0)
        credentials = {'email': 'fast@example.invalid', 'password': 'synthetic-example'}
        observed = []

        def observe(status, payload):
            with api.db() as reader:
                if 'session' in payload:
                    handler.headers['Authorization'] = 'Bearer ' + payload['session']['access_token']
                registered = reader.execute('select 1 from users where email=?', (credentials['email'],)).fetchone()
                logged_in = api.get_auth_user(reader, handler.headers)
                observed.append((status, bool(registered), bool(logged_in)))

        self.c.commit()
        handler._send = observe
        handler._read_json = lambda: {**credentials, 'include_profile': True}
        with patch.object(api, 'rate_limited', return_value=False):
            for action in ('signup', 'signin', 'signout'):
                handler.path = '/api/auth/' + action
                handler.do_POST()
        self.assertEqual(observed, [(200, True, False), (200, True, True), (200, True, False)])

    def test_session_uses_only_its_own_profile_and_keeps_original_images(self):
        p = api.get_profile(self.c, self.user['id'])
        p.update(status='pending', avatar_url='data:image/png;base64,AAAA',
                 cover_url='data:image/jpeg;base64,' + 'A' * 100000, manga_state={'seconds': 7})
        api.upsert_row(self.c, 'profiles', p)
        legacy = api.session_response(self.c, self.user, 'example', {})
        self.assertEqual(legacy, {'session': {'access_token': 'example', 'user': self.user}, 'user': self.user})
        with patch.object(api, 'load_rows', side_effect=AssertionError('full table scan')):
            auth = api.session_response(self.c, self.user, 'example', {'include_profile': True, 'id': 'other'})
            profile = auth['session']['profile']
            self.assertEqual(profile['id'], self.user['id'])
            self.assertEqual(profile['status'], 'pending')
            self.assertEqual(profile['manga_state'], {'seconds': 7})
            self.assertNotIn('avatar_url', profile)
            self.assertNotIn('cover_url', profile)
            self.assertEqual(auth['session']['deferred_images'], ['avatar_url', 'cover_url'])
            for field in ('avatar_url', 'cover_url', 'manga_state'):
                status, res = api.handle_query(self.c, self.user, {
                    'table': 'profiles', 'select': field,
                    'filters': [{'op': 'eq', 'key': 'id', 'value': p['id']}]})
                self.assertEqual((status, res['data']), (200, [{field: p[field]}]))
            self.assertEqual(api.get_profile(self.c, p['id']), p)

    def test_profile_index_preserves_other_filters_and_missing_row(self):
        filters = [{'op': 'eq', 'key': 'id', 'value': self.user['id']},
                   {'op': 'eq', 'key': 'status', 'value': 'rejected'}]
        status, res = api.handle_query(self.c, self.user, {'table': 'profiles', 'filters': filters})
        self.assertEqual((status, res['count'], res['data']), (200, 0, []))
        self.c.execute("delete from rows where table_name='profiles' and id=?", (self.user['id'],))
        session = api.session_response(self.c, self.user, 'example', {'include_profile': True})['session']
        self.assertNotIn('profile', session)

    def test_profile_update_can_acknowledge_without_echoing_artwork(self):
        uid = self.user['id']
        status, res = api.handle_query(self.c, self.user, {
            'table': 'profiles', 'action': 'update', 'select': 'id',
            'values': {'avatar_url': 'data:image/jpeg;base64,AAAA'},
            'filters': [{'op': 'eq', 'key': 'id', 'value': uid}]})
        self.assertEqual((status, res), (200, {'count': 1, 'data': [{'id': uid}]}))
        self.assertEqual(api.get_profile(self.c, uid)['avatar_url'], 'data:image/jpeg;base64,AAAA')

    def test_expired_session_rejected_and_deleted(self):
        token = api.make_session(self.c, self.user['id'])
        expired = int(__import__('time').time()) - api.SESSION_TTL_SECONDS - 10
        self.c.execute('update sessions set created_at=? where token=?', (expired, token))
        self.assertIsNone(api.get_auth_user(self.c, {'authorization': f'Bearer {token}'}))
        self.assertIsNone(self.c.execute('select 1 from sessions where token=?', (token,)).fetchone())


class TelegramTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from cryptography.hazmat.primitives.asymmetric import rsa
        import jwt
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        jwk = jwt.algorithms.RSAAlgorithm.to_jwk(cls.key.public_key(), as_dict=True)
        cls.keys = jwt.PyJWKSet([{**jwk, 'kid': 'test', 'alg': 'RS256'}])

    def setUp(self):
        api.init_db()
        with api.db() as c:
            c.execute('delete from users')
            self.owner = make_user(c, 'member@example.com')
            self.token = api.make_session(c, self.owner['id'])
            self.other = api.make_session(c, make_user(c, 'second@example.com')['id'])
        for mock in (patch.object(api, 'TELEGRAM_CLIENT_ID', '123456789'),
                     patch.object(api, 'telegram_keys', return_value=self.keys),
                     patch.object(api, 'rate_limited', return_value=False),
                     patch.object(api, 'WHITELIST_ENABLED', True)):
            mock.start()
            self.addCleanup(mock.stop)

    def post(self, body, token='', path='telegram'):
        h = object.__new__(api.Handler)
        h.path = '/api/auth/' + path
        h.headers = HTTPMessage()
        if token:
            h.headers['Authorization'] = 'Bearer ' + token
        h.client_address = ('127.0.0.1', 0)
        h._read_json = lambda: body
        h._send = lambda s, p: setattr(h, 'response', (s, p))
        h.do_POST()
        return h.response

    def start(self, action, token=''):
        status, info = self.post({'action': action}, token, 'telegram/start')
        self.assertEqual(status, 200)
        return info

    def proof(self, action='login', token='', **claims):
        import jwt
        now = int(api.time.time())
        nonce = self.start(action, token)['nonce']
        data = {'iss': 'https://oauth.telegram.org', 'aud': '123456789', 'sub': '9000000000000000123',
                'iat': now, 'exp': now + 3600, 'nonce': nonce, **claims}
        signed = jwt.encode(data, self.key, algorithm='RS256', headers={'kid': 'test'})
        return {'nonce': nonce, 'idToken': signed, 'action': action, 'include_profile': True}

    def test_link_then_login_keeps_identity_and_consumes_challenge(self):
        proof = self.proof('link', self.token)
        self.assertTrue(self.post(proof, self.token)[1]['linked'])
        self.assertTrue(self.start('link', self.token)['linked'])
        self.assertEqual(self.post(proof, self.token)[0], 401)
        login = self.proof()
        status, body = self.post(login)
        self.assertEqual(status, 200)
        self.assertEqual(body['user'], self.owner)
        self.assertEqual(body['session']['profile']['status'], 'approved')
        self.assertNotIn('9000000000000000123', str(body))
        self.assertEqual(self.post(login)[0], 401)
        self.assertEqual(self.post(self.proof('link', self.other), self.other)[0], 409)

    def test_only_owner_can_see_and_remove_link_without_losing_profile(self):
        proof = self.proof('link', self.token, preferred_username='member_tg', name='Alice')
        status, info = self.post({**proof, 'label': '@spoof'}, self.token)
        self.assertEqual(status, 200)
        self.assertEqual(info['label'], '@member_tg')
        self.assertTrue(info['can_unlink'])
        self.assertNotIn('9000000000000000123', str(info))
        self.assertEqual(self.start('link', self.token), info)
        self.assertNotIn('label', self.start('link', self.other))
        self.assertNotIn('label', self.start('login'))
        self.assertNotIn('member_tg', str(self.post({'include_profile': True}, self.token, 'session')))
        request = {'link_id': info['link_id'], 'user_id': self.owner['id']}
        self.assertEqual(self.post(request, path='telegram/unlink')[0], 401)
        self.assertEqual(self.post(request, self.other, 'telegram/unlink')[0], 409)
        self.assertEqual(self.post({}, self.token, 'telegram/unlink')[0], 400)
        self.assertEqual(self.post(request, self.token, 'telegram/unlink'), (200, {'linked': False}))
        self.assertEqual(self.post(self.proof())[0], 404)
        self.assertEqual(self.post({}, self.token, 'session')[1]['session']['user'], self.owner)
        second = self.proof('link', self.token, sub='new-subject', name='Another member')
        self.assertEqual(self.post(second, self.token)[1]['label'], 'Another member')
        self.assertEqual(self.post(request, self.token, 'telegram/unlink')[0], 409)
        self.assertEqual(self.start('link', self.token)['label'], 'Another member')

    def test_only_login_method_is_protected(self):
        status, registered = self.post(self.proof('signup', name='Viewer'))
        self.assertEqual(status, 200)
        token = registered['session']['access_token']
        info = self.start('link', token)
        self.assertEqual(info['label'], 'Viewer')
        self.assertFalse(info['can_unlink'])
        self.assertEqual(self.post(info, token, 'telegram/unlink')[0], 403)
        self.assertEqual(self.post(self.proof())[1]['user'], registered['user'])

    def test_migrate_old_link_and_confirm_same_telegram_only(self):
        with api.db() as c:
            c.execute('drop table telegram_links')
            c.execute('create table telegram_links(subject text primary key not null, user_id text unique not null references users(id) on delete cascade)')
            c.execute('insert into telegram_links values(?,?)', ('9000000000000000123', self.owner['id']))
        api.init_db()
        old = self.start('link', self.token)
        api.init_db()
        self.assertTrue(old['linked'])
        self.assertFalse(old['label'])
        self.assertEqual(self.start('link', self.token)['link_id'], old['link_id'])
        wrong = self.proof('link', self.token, sub='other', preferred_username='intruder')
        self.assertEqual(self.post(wrong, self.token)[0], 409)
        self.assertFalse(self.start('link', self.token)['label'])
        same = self.proof('link', self.token, preferred_username='correct')
        self.assertEqual(self.post(same, self.token)[1]['label'], '@correct')
        self.assertEqual(self.post(self.proof(preferred_username='renamed'))[0], 200)
        self.assertEqual(self.start('link', self.token)['label'], '@renamed')
        self.assertEqual(self.post(self.proof())[0], 200)
        self.assertEqual(self.start('link', self.token)['label'], '@renamed')

    def test_late_metadata_confirmation_cannot_restore_a_removed_link(self):
        self.post(self.proof('link', self.token), self.token)
        info = self.start('link', self.token)
        proof = self.proof('link', self.token, preferred_username='late')
        self.assertEqual(self.post(info, self.token, 'telegram/unlink')[0], 200)
        self.assertEqual(self.post(proof, self.token)[0], 409)
        self.assertNotIn('linked', self.start('link', self.token))

    def test_link_requires_same_active_session_and_intent(self):
        self.assertEqual(self.post({'action': 'link'}, path='telegram/start')[0], 401)
        proof = self.proof('link', self.token)
        self.assertEqual(self.post(proof, self.other)[0], 401)
        self.assertEqual(self.post({**self.proof(), 'action': 'link'}, self.token)[0], 401)
        proof = self.proof('link', self.token)
        self.post({}, self.token, 'signout')
        self.assertEqual(self.post(proof, self.token)[0], 401)

    def test_registration_explicit_pending_without_email_merge(self):
        claims = {'name': 'Example', 'email': 'admin@example.com', 'is_admin': True}
        self.assertEqual(self.post(self.proof(**claims))[0], 404)
        status, result = self.post(self.proof('signup', **claims))
        self.assertEqual(status, 200)
        p = result['session']['profile']
        self.assertEqual(p['status'], 'pending')
        self.assertFalse(p['is_admin'])
        self.assertNotIn('admin@example.com', str(result))
        self.assertEqual(self.post(self.proof())[1]['user'], result['user'])
        self.assertEqual(self.post(self.proof('signup'))[0], 409)
        with api.db() as c:
            self.assertEqual(c.execute('select count(*) from users').fetchone()[0], 3)

    def test_invalid_proofs_never_sign_up(self):
        for claims in ({'iss': 'https://invalid.example'}, {'aud': '111'}, {'exp': 1},
                       {'nonce': 'wrong'}, {'sub': ''}, {'iat': int(api.time.time()) + 3600}):
            self.assertEqual(self.post(self.proof('signup', **claims))[0], 401)
        proof = self.proof('signup')
        proof['idToken'] = proof['idToken'].rsplit('.', 1)[0] + '.AAAA'
        self.assertEqual(self.post(proof)[0], 401)
        proof = self.proof('signup')
        with patch.object(api.time, 'monotonic', return_value=api.time.monotonic() + 601):
            self.assertEqual(self.post(proof)[0], 401)
        with api.db() as c:
            self.assertEqual(c.execute('select count(*) from users').fetchone()[0], 2)
            self.assertEqual(c.execute('select count(*) from telegram_links').fetchone()[0], 0)

    def test_unconfigured_and_unavailable(self):
        with patch.object(api, 'TELEGRAM_CLIENT_ID', ''):
            self.assertEqual(self.post({'action': 'login'}, path='telegram/start')[0], 503)
        with patch.object(api, 'telegram_key', side_effect=OSError('private detail')):
            status, payload = self.post(self.proof('signup'))
            self.assertEqual(status, 503)
            self.assertNotIn('private detail', str(payload))


class RateLimitTests(unittest.TestCase):
    def test_rate_limit_kicks_in(self):
        key = f'test:{uuid.uuid4()}'
        for _ in range(api.AUTH_RATE_LIMIT):
            self.assertFalse(api.rate_limited(key))
        self.assertTrue(api.rate_limited(key))


class StatusPolicyTests(unittest.TestCase):
    def test_default_status(self):
        api.WHITELIST_ENABLED = True
        self.assertEqual(api.default_status('admin@example.com'), 'approved')
        self.assertEqual(api.default_status('rando@example.com'), 'pending')
        api.WHITELIST_ENABLED = False
        self.assertEqual(api.default_status('rando@example.com'), 'approved')
        api.WHITELIST_ENABLED = True


if __name__ == '__main__':
    unittest.main(verbosity=2)
