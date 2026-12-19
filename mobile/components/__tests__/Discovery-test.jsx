import { FlatList, Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import MoodScreen from '../../app/mood';
import SearchScreen from '../../app/search';
import { api } from '../../lib/tmdb';

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('../../lib/tmdb', () => ({ api: jest.fn() }));
jest.mock('../components/MediaCard', () => () => null);

let app;
const press = label => act(async () => {
  let node = app.root.findAllByType(Text).find(t => t.props.children === label);
  while (node && !node.props.onPress) node = node.parent;
  await node.props.onPress();
});
const mount = view => act(async () => { app = renderer.create(view); });
const type = term => act(() => app.root.findByType(TextInput).props.onChangeText(term));
afterEach(() => {
  act(() => app.unmount());
  jest.clearAllMocks();
});

it('submits the chosen duration immediately and recovers when the catalog returns no data', async () => {
  api.mockResolvedValueOnce(null).mockResolvedValueOnce({ results: [{ id: 1 }] });
  await mount(<MoodScreen />);
  await press('Весело');
  await press('Фильм');
  await press('До 90 мин');
  expect(api.mock.calls[0][0]).toContain('with_runtime.lte=90');
  expect(app.root.findAllByType(Text).some(t => String(t.props.children).includes('Каталог не ответил'))).toBe(true);
  await press('120+ мин');
  expect(api.mock.calls[1][0]).toContain('with_runtime.gte=120');
  await press('🔄 Заново');
  await press('Страшно');
  await press('Сериал');
  api.mockResolvedValueOnce({ results: [] });
  await press('🔍 Подобрать');
  expect(api.mock.calls[2][0]).toContain('/discover/tv?with_genres=9648');
});

it('does not display older search results over a newer query', async () => {
  let release;
  api.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce({ results: [{ id: 2, media_type: 'tv' }, { id: 3, media_type: 'person' }] });
  await mount(<SearchScreen />);
  type('Первый');
  act(() => { app.root.findByType(TextInput).props.onSubmitEditing(); });
  type('Второй');
  await press('Найти');
  await act(async () => { release({ results: [{ id: 1, media_type: 'movie' }] }); });
  expect(app.root.findByType(FlatList).props.data).toEqual([{ id: 2, media_type: 'tv' }]);
  type('');
  expect(app.root.findByType(FlatList).props.data).toEqual([]);
});
