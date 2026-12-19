import { Alert, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { DataProvider, useData } from '../../providers/DataProvider';
import { SocialProvider } from '../../providers/SocialProvider';
import ProfileScreen from '../../app/(tabs)/profile';
import { supabase } from '../../lib/supabase';

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-haptics', () => ({}));
jest.mock('../../providers/AuthProvider', () => {
  const user = { id: 'qa' };
  return { useAuth: () => ({ user, userApproved: true }) };
});
jest.mock('../../lib/tmdb', () => ({ api: async () => null }));
jest.mock('../../lib/config', () => ({}));
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('../components/MediaCard', () => () => null);
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), channel: () => ({ on() { return this; }, subscribe() {} }), removeChannel() {} } }));

let app, data, fail;
const mutations = [];
const writes = [];
beforeEach(async () => {
  function Screen() {
    data = useData();
    return <ProfileScreen />;
  }
  fail = false;
  mutations.length = writes.length = 0;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  supabase.from.mockImplementation(table => {
    const rows = { history: [{ item_id: '5' }], user_collections: [{ id: 'c', title: 'Лето', items: [{ id: '5' }] }] };
    const query = {
      select() { return this; }, order() { return this; }, limit() { return this; },
      filters: {}, eq(key, value) { this.filters[key] = value; return this; }, or() { return this; },
      delete() { this.write = true; return this; },
      update(value) { this.write = value; return this; },
      upsert(value, options) { this.write = value; this.options = options; return this; },
      then(resolve) {
        if (this.write) {
          mutations.push([table, this.write]);
          writes.push({ table, filters: this.filters, conflict: this.options?.onConflict });
        }
        resolve({ data: rows[table] || [], error: fail && this.write ? { message: 'offline' } : null });
      },
    };
    return query;
  });
  await act(async () => {
    app = renderer.create(<DataProvider><SocialProvider><Screen /></SocialProvider></DataProvider>);
  });
});
afterEach(() => {
  act(() => app.unmount());
  jest.restoreAllMocks();
});

const hasText = (root, value) => root.findAllByType(Text).some(t => t.props.children === value);
const press = value => act(async () => {
  let button = app.root.findAllByType(Text).find(t => t.props.children === value);
  while (button && !button.props.onPress) button = button.parent;
  if (!button) throw new Error('Missing action ' + value);
  await button.props.onPress();
});

it('keeps collection items on rename and leaves the editor open if saving fails', async () => {
  await press('📁 Коллекции');
  expect(hasText(app.root, 'Лето')).toBe(true);
  await press('✏️ Изменить');
  fail = true;
  await press('Сохранить');
  expect(mutations[0]).toEqual(['user_collections', { title: 'Лето', items: [{ id: '5' }] }]);
  expect(hasText(app.root, 'Сохранить')).toBe(true);
  fail = false;
  await press('Сохранить');
  expect(hasText(app.root, 'Сохранить')).toBe(false);
});

it('waits for confirmation and a successful deletion before clearing history', async () => {
  await press('⚙️');
  for (const offline of [true, false]) {
    fail = offline;
    await press('Очистить историю');
    const options = Alert.alert.mock.calls.at(-1)[2];
    expect(data.history).toHaveLength(1);
    await act(async () => options.find(o => o.style === 'destructive').onPress());
    expect(data.history).toHaveLength(fail ? 1 : 0);
  }
});

it('keeps TV status on a failed change and when removing the matching movie', async () => {
  const set = (type, status) => act(async () => { await data.setItemStatus({ id: 5 }, type, status); });
  await set('tv', 'watching');
  await set('movie', 'planned');
  fail = true;
  await set('tv', 'dropped');
  fail = false;
  await set('movie', 'planned');
  expect(data.getItemStatus(5, 'movie')).toBeNull();
  expect(data.getItemStatus(5, 'tv')).toBe('watching');
});

it.each([['favorites', 'toggleFavorite'], ['watchlist', 'toggleWatchlist']])('separates movie and series ids in %s', async (table, toggle) => {
  const pressItem = type => act(async () => { await data[toggle]({ id: 5 }, type); });
  await pressItem('movie');
  await pressItem('tv');
  expect(writes.at(-1).conflict).toBe('user_id,item_id,media_type');
  fail = true;
  await pressItem('tv');
  expect(data[table]).toHaveLength(2);
  fail = false;
  await pressItem('tv');
  expect(data[table].map(i => i.media_type)).toEqual(['movie']);
  expect(writes.at(-1).filters).toEqual({ user_id: 'qa', item_id: '5', media_type: 'tv' });
});

it('preserves both histories across failed and repeated updates', async () => {
  const play = ep => act(async () => { await data.addToHistory({ id: 5 }, 'tv', 2, ep); });
  await play(4);
  fail = true;
  await play(5);
  expect(data.history[0].last_episode).toBe(4);
  fail = false;
  await play(6);
  expect(data.history).toHaveLength(2);
  expect(data.history[0].last_episode).toBe(6);
  expect(writes.at(-1).conflict).toBe('user_id,item_id,media_type');
});
