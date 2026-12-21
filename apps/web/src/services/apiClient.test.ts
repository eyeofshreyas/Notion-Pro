import { configureStore } from '@reduxjs/toolkit';
import { apiClient } from './apiClient';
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

const testApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    protectedThing: builder.query<{ ok: boolean }, void>({ query: () => '/protected' }),
  }),
});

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

test('retries the original request once after a successful silent refresh', async () => {
  const store = buildStore();
  store.dispatch(setCredentials({ accessToken: 'stale-token', user: { id: '1', name: 'A', email: 'a@b.com' } }));

  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    if (url.includes('/protected')) {
      if (calls.filter((c) => c.includes('/protected')).length === 1) {
        return jsonResponse(401, { success: false, error: { message: 'Unauthorized' } });
      }
      return jsonResponse(200, { success: true, data: { ok: true } });
    }
    if (url.includes('/auth/refresh')) {
      return jsonResponse(200, { success: true, data: { accessToken: 'fresh-token' } });
    }
    throw new Error(`unexpected fetch call: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const result = await store.dispatch(testApi.endpoints.protectedThing.initiate());

  expect(calls).toHaveLength(3);
  expect(calls[0]).toContain('/protected');
  expect(calls[1]).toContain('/auth/refresh');
  expect(calls[2]).toContain('/protected');
  expect(result.data).toEqual({ success: true, data: { ok: true } });
  expect(selectAccessToken(store.getState())).toBe('fresh-token');
});

test('clears credentials and does not loop forever when refresh itself returns 401', async () => {
  const store = buildStore();
  store.dispatch(setCredentials({ accessToken: 'stale-token', user: { id: '1', name: 'A', email: 'a@b.com' } }));

  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    if (url.includes('/protected')) {
      return jsonResponse(401, { success: false, error: { message: 'Unauthorized' } });
    }
    if (url.includes('/auth/refresh')) {
      return jsonResponse(401, { success: false, error: { message: 'Invalid session' } });
    }
    throw new Error(`unexpected fetch call: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const result = await store.dispatch(testApi.endpoints.protectedThing.initiate());

  expect(calls).toHaveLength(2);
  expect(calls[0]).toContain('/protected');
  expect(calls[1]).toContain('/auth/refresh');
  expect(result.error).toBeTruthy();
  expect(selectAccessToken(store.getState())).toBeNull();
  expect(selectCurrentUser(store.getState())).toBeNull();
});
