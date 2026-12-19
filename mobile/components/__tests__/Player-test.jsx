import { Platform, Text, Alert } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { useLocalSearchParams, useRouter } from 'expo-router';
import ExpoPip from 'expo-pip';
import Player from '../../app/player';

jest.mock('expo-router', () => ({ useRouter: jest.fn(), useLocalSearchParams: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
jest.mock('expo-screen-orientation', () => ({
  unlockAsync: jest.fn(), lockAsync: jest.fn(), OrientationLock: { PORTRAIT_UP: 1 },
}));
jest.mock('react-native-webview', () => ({ WebView: 'View' }));
jest.mock('expo-pip', () => ({ isAvailable: jest.fn(), isInPipMode: jest.fn(), enterPipMode: jest.fn() }));

const os = Platform.OS;
const back = jest.fn();
let app;
const mount = () => act(async () => { app = renderer.create(<Player />); });
const buttons = () => app.root.findAllByType(Text).map(element => {
  let parent = element.parent;
  while (parent && !parent.props.onPress) parent = parent.parent;
  return parent;
}).filter(Boolean);
const press = index => act(async () => { await buttons()[index].props.onPress(); });

beforeEach(() => {
  Platform.OS = 'android';
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
  useRouter.mockReturnValue({ back });
  useLocalSearchParams.mockReturnValue({ title: 'Кино', url: 'https://example.invalid/player' });
  ExpoPip.isAvailable.mockReturnValue(true);
  ExpoPip.isInPipMode.mockReturnValue(false);
});

afterEach(() => {
  act(() => app?.unmount());
  Platform.OS = os;
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('opens PiP with the synchronous Android API and keeps Close active', async () => {
  await mount();
  expect(buttons()).toHaveLength(2);
  await press(1);
  expect(ExpoPip.enterPipMode).toHaveBeenCalledWith({ width: 280, height: 158, title: 'Кино' });
  await press(0);
  expect(back).toHaveBeenCalled();
});

it('does not offer PiP without the native module', async () => {
  ExpoPip.isInPipMode.mockReturnValue(undefined);
  await mount();
  expect(buttons()).toHaveLength(1);
});

it.each([['ios', '17'], ['android', 25]])('hides the Android shortcut on %s %s', async (system, version) => {
  Platform.OS = system;
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
  await mount();
  expect(buttons()).toHaveLength(1);
  expect(ExpoPip.isAvailable).not.toHaveBeenCalled();
});

it('keeps the video usable if Android refuses picture in picture', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  ExpoPip.enterPipMode.mockImplementationOnce(() => { throw new Error('unavailable'); });
  await mount();
  await press(1);
  expect(Alert.alert).toHaveBeenCalled();
  expect(buttons()).toHaveLength(1);
  await press(0);
  expect(back).toHaveBeenCalled();
});

it('allows leaving when the video address is missing', async () => {
  useLocalSearchParams.mockReturnValue({});
  await mount();
  expect(buttons()).toHaveLength(1);
  await press(0);
  expect(back).toHaveBeenCalled();
});
