import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import DetailsScreen from '../../app/details/[type]/[id]';
import { api, searchCollaps } from '../../lib/tmdb';
import { useData } from '../../providers/DataProvider';
import { useRouter } from 'expo-router';

jest.mock('expo-router', () => ({ useRouter: jest.fn(), useLocalSearchParams: () => ({ type: 'tv', id: '42' }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('../../providers/DataProvider', () => ({ useData: jest.fn() }));
jest.mock('../../lib/tmdb', () => ({ api: jest.fn(), searchCollaps: jest.fn() }));
jest.mock('../../lib/config', () => ({}));
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('../components/MediaCard', () => () => null);
jest.mock('../../lib/supabase', () => ({
  supabase: { from: () => ({
    select() { return this; }, order() { return this; }, eq() { return this; },
    limit() { return Promise.resolve({ data: [] }); },
  }) },
}));

let app;
const media = {
  id: 42, name: 'Сериал', number_of_seasons: 3,
  seasons: [{ season_number: 2, episode_count: 8 }, { season_number: 3, episode_count: 2 }],
  external_ids: { imdb_id: 'tt12345' },
};
const push = jest.fn(), setItemStatus = jest.fn(), addToHistory = jest.fn();
const button = label => {
  let node = app.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0] ||
    app.root.findAllByType(Text).find(t => [t.props.children].flat().includes(label));
  while (node && !node.props.onPress) node = node.parent;
  return node;
};
const press = label => act(async () => { await button(label).props.onPress(); });
const mount = () => act(async () => { app = renderer.create(<DetailsScreen />); });

beforeEach(() => {
  jest.clearAllMocks();
  useRouter.mockReturnValue({ push });
  useData.mockReturnValue({
    favorites: [], watchlist: [{ item_id: '42', media_type: 'movie' }],
    history: [{ item_id: '42', media_type: 'movie' }, { item_id: '42', media_type: 'tv', last_season: 2, last_episode: 8 }],
    getItemStatus: () => null, setItemStatus, addToHistory,
  });
  api.mockResolvedValue(media);
  searchCollaps.mockResolvedValue({ iframe_url: 'https://example.org/player' });
});
afterEach(() => act(() => app.unmount()));

it('uses the right series, resets episode on season change and applies both values', async () => {
  await mount();
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('/tv/42?append_to_response=external_ids,recommendations');
  expect(searchCollaps).toHaveBeenCalledWith('12345');
  expect(button('Буду смотреть')).toBeDefined();
  expect(button('Серия плюс').props.disabled).toBe(true);
  await press('Сезон плюс');
  expect(button('Сезон плюс').props.disabled).toBe(true);
  expect(button('Серия минус').props.disabled).toBe(true);
  await press('Серия плюс');
  expect(button('Серия плюс').props.disabled).toBe(true);
  await press('▶ Смотреть');
  expect(push.mock.calls[0][0].params.url).toContain('/tv/42/3/2');
  expect(addToHistory).toHaveBeenCalledWith(media, 'tv', 3, 2);
});

it('retries an unavailable card and keeps status open when the server rejects a change', async () => {
  api.mockResolvedValueOnce(null);
  await mount();
  await press('Повторить');
  await press('Статус');
  setItemStatus.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await press('Смотрю');
  expect(button('Смотрю')).toBeDefined();
  await press('Смотрю');
  expect(setItemStatus).toHaveBeenCalledWith(media, 'tv', 'watching');
  expect(button('Смотрю')).toBeUndefined();
});
