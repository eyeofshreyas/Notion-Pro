import { configureStore } from '@reduxjs/toolkit';
import { apiClient } from './apiClient';
import { authApi } from './authApi';
import authReducer, {
  setCredentials,
  selectAccessToken,
  selectCurrentUser,
} from '../store/authSlice';

function buildStore() {
  return configureStore({
    reducer: {
      auth: authReducer,
      [apiClient.reducerPath]: apiClient.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(apiClient.middleware),
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  document.cookie = '__Host-csrf_token=csrf-abc';
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = '__Host-csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

test('logout clears local credentials and resets the api cache on success', async () => {
  const store = buildStore();
  store.dispatch(
    setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/auth/me')) {
        return jsonResponse(200, { success: true, data: { id: '1', name: 'A', email: 'a@b.com' } });
      }
      return jsonResponse(200, { success: true, data: null });
    }),
  );

  // Seed the api cache with something so resetApiState actually has
  // something to prove it cleared — otherwise this assertion would pass
  // trivially even if the reset call were accidentally dropped.
  await store.dispatch(authApi.endpoints.getMe.initiate());
  expect(Object.keys(store.getState().api.queries).length).toBeGreaterThan(0);

  await store.dispatch(authApi.endpoints.logout.initiate());

  expect(selectAccessToken(store.getState())).toBeNull();
  expect(selectCurrentUser(store.getState())).toBeNull();
  expect(store.getState().api.queries).toEqual({});
});

test('logout clears local credentials even when the server call fails', async () => {
  const store = buildStore();
  store.dispatch(
    setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(500, { success: false, error: { message: 'boom' } })),
  );

  await store.dispatch(authApi.endpoints.logout.initiate());

  expect(selectAccessToken(store.getState())).toBeNull();
  expect(selectCurrentUser(store.getState())).toBeNull();
});
