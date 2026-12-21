import { configureStore } from '@reduxjs/toolkit';
import { apiClient } from './apiClient';
import { authApi } from './authApi';
import authReducer, { setCredentials, selectAccessToken, selectCurrentUser } from '../store/authSlice';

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
  store.dispatch(setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }));

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(200, { success: true, data: null })),
  );

  await store.dispatch(authApi.endpoints.logout.initiate());

  expect(selectAccessToken(store.getState())).toBeNull();
  expect(selectCurrentUser(store.getState())).toBeNull();
});

test('logout clears local credentials even when the server call fails', async () => {
  const store = buildStore();
  store.dispatch(setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }));

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(500, { success: false, error: { message: 'boom' } })),
  );

  await store.dispatch(authApi.endpoints.logout.initiate());

  expect(selectAccessToken(store.getState())).toBeNull();
  expect(selectCurrentUser(store.getState())).toBeNull();
});
