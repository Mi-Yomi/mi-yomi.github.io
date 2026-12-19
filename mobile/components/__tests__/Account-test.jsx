import { Alert } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { AuthProvider, useAuth } from '../../providers/AuthProvider';
import { supabase } from '../../lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => 'fixture-session'), setItem: jest.fn(), removeItem: jest.fn(),
}));
jest.mock('../../lib/config', () => ({ HADES_API_URL: 'https://fixture.invalid', ADMIN_USERNAME: 'old', ADMIN_TAG: '0000' }));
jest.mock('expo-linking', () => ({}));
jest.mock('expo-web-browser', () => ({}));

let app, account;
const user = { id: 'test' };
const profile = { ...user, username: 'old', tag: '0000', status: 'pending', is_admin: false };
const session = { user, profile, access_token: 'fixture-session' };
const original = global.fetch;
const response = (value, status = 200) => ({ ok: status === 200, status, json: async () => value });
const reply = (value, status) => global.fetch.mockResolvedValueOnce(response(value, status));
const request = i => JSON.parse(global.fetch.mock.calls[i][1].body);
function Probe() {
  account = useAuth();
  return null;
}
const start = () => act(async () => { app = renderer.create(<AuthProvider><Probe /></AuthProvider>); });
const signin = async () => { await supabase.auth.signInWithPassword({ email: 'test@example.org', password: 'fixture' }); };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  global.fetch = jest.fn();
});
afterEach(() => {
  act(() => app.unmount());
  global.fetch = original;
  jest.restoreAllMocks();
});

it('keeps a session after network errors and does not elevate a matching name and tag', async () => {
  global.fetch.mockRejectedValueOnce(new Error('offline'));
  await start();
  expect(account.loading).toBe(false);
  expect(account.sessionError).toBe(true);
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  reply({ session });
  await act(async () => { await account.restoreSession(); });
  expect(account.sessionError).toBe(false);
  expect(account.userApproved).toBe(false);
  expect(account.isAdmin).toBe(false);
  expect(request(1).include_profile).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

it('refuses a mismatched profile and never inserts one after a failed read', async () => {
  reply({ session: { ...session, profile: { id: 'wrong', is_admin: true } } });
  reply({ error: 'offline' }, 503);
  await start();
  expect(account.sessionError).toBe(true);
  expect(account.userApproved).toBe(false);
  expect(request(1).action).toBe('select');
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

it('rejects failed name changes and accepts confirmed ones', async () => {
  reply({ session: { ...session, profile: { ...profile, status: 'approved' } } });
  await start();
  expect(account.userApproved).toBe(true);
  reply({ error: 'offline' }, 503);
  await act(async () => { expect(await account.updateUsername('New')).toBe(false); });
  expect(account.userProfile.username).toBe('old');
  reply({ data: [{}], count: 1 });
  await act(async () => { expect(await account.updateUsername(' New ')).toBe(true); });
  expect(account.userProfile.username).toBe('New');
});

it('ignores an old avatar after another user signs in', async () => {
  let release;
  reply({ session: { ...session, deferred_images: ['avatar_url'] } });
  global.fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await start();
  expect(account.loading).toBe(false);
  reply({ session: { user: { id: 'next' }, profile: { id: 'next', status: 'approved' }, access_token: 'next-session' } });
  await act(signin);
  expect(request(2).include_profile).toBe(true);
  await act(async () => { release(response({ data: [{ id: 'test', avatar_url: 'old-avatar' }] })); });
  expect(account.userProfile.id).toBe('next');
  expect(account.userProfile.avatar_url).toBeUndefined();
});

it('clears the local token when the server reports expiration', async () => {
  reply({ session: null });
  await start();
  expect(account.user).toBeNull();
  expect(account.sessionError).toBe(false);
  expect(AsyncStorage.removeItem).toHaveBeenCalled();
});
