import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { useLocalSearchParams, useRouter } from 'expo-router';
import FriendProfileScreen from '../../app/friend-profile';
import { supabase } from '../../lib/supabase';

jest.mock('expo-router', () => ({ useLocalSearchParams: jest.fn(), useRouter: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../providers/SocialProvider', () => ({ useSocial: () => ({ friends: [] }) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../lib/config', () => ({ IMG_SM: 'https://example.invalid' }));

let app, finish, offline;
const push = jest.fn();
const open = id => act(async () => {
  useLocalSearchParams.mockReturnValue({ friendId: id });
  if (app) app.update(<FriendProfileScreen />);
  else app = renderer.create(<FriendProfileScreen />);
});
const has = label => app.root.findAllByType(Text).some(node => [node.props.children].flat().includes(label));
const press = label => act(async () => {
  let target = app.root.findAllByType(Text).find(node => node.props.children === label);
  while (target && !target.props.onPress) target = target.parent;
  if (!target) throw new Error('Missing action ' + label);
  await target.props.onPress();
});
beforeEach(() => {
  jest.clearAllMocks();
  offline = false;
  useRouter.mockReturnValue({ push });
  supabase.from.mockImplementation(table => ({
    eq(_, id) { this.owner = id; return this; },
    select() { return this; }, single() { return this; }, order() { return this; }, limit() { return this; },
    then(resolve) {
      const id = this.owner;
      if (table === 'profiles') {
        const done = () => resolve({ data: { id, username: 'Друг ' + id } });
        if (id === 'late') finish = done;
        else done();
      } else if (table === 'reviews') {
        resolve(offline ? { error: 'offline' } : { data: [{ id, title: 'Отзыв ' + id, movie_id: 42, media_type: 'tv' }] });
      } else if (table === 'history') {
        resolve({ data: [{ item_id: '7', title: 'История ' + id, media_type: 'movie' }] });
      } else resolve({ data: [] });
    },
  }));
});
afterEach(() => {
  act(() => app?.unmount());
  app = null;
});

it('does not replace the next friend with late results and preserves media type on navigation', async () => {
  await open('late');
  await open('new');
  await act(async () => finish());
  expect(has('Друг new')).toBe(true);
  expect(has('Отзыв late')).toBe(false);
  expect(supabase.from).toHaveBeenCalledTimes(8);
  await press('История new');
  expect(push).toHaveBeenCalledWith('/details/movie/7');
  await press('Отзыв new');
  expect(push).toHaveBeenCalledWith('/details/tv/42');
});

it('retains available rows and retries a partial failure', async () => {
  offline = true;
  await open('new');
  expect(has('История new')).toBe(true);
  expect(has('Повторить')).toBe(true);
  offline = false;
  await press('Повторить');
  expect(has('Отзыв new')).toBe(true);
  expect(has('Повторить')).toBe(false);
});
