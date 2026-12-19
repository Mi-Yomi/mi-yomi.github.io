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
  return { useAuth: () => ({ user }) };
});
jest.mock('../../lib/tmdb', () => ({ api: async () => null }));
jest.mock('../../lib/config', () => ({}));
jest.mock('../../lib/utils', () => ({}));
jest.mock('../components/MediaCard', () => () => null);
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), channel: () => ({ on() { return this; }, subscribe() {} }), removeChannel() {} } }));

let app, data, fail;
const mutations = [];
beforeEach(async () => {
  function Screen() {
    data = useData();
    return <ProfileScreen />;
  }
  fail = false;
  mutations.length = 0;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  supabase.from.mockImplementation(table => {
    const rows = { history: [{ item_id: '5' }], user_collections: [{ id: 'c', title: 'Лето', items: [{ id: '5' }] }] };
    const query = {
      select() { return this; }, order() { return this; }, limit() { return this; },
      eq() { return this; }, or() { return this; },
      delete() { this.write = true; return this; },
      update(value) { this.write = value; return this; },
      upsert(value) { this.write = value; return this; },
      then(resolve) {
        if (this.write) mutations.push([table, this.write]);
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
