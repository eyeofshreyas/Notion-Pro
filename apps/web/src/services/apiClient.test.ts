import { configureStore } from '@reduxjs/toolkit';
import { apiClient } from './apiClient';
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

const testApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    protectedThing: builder.query<{ ok: boolean }, void>({ query: () => '/protected' }),
    // A mutation, not a query, so two dispatches aren't deduped into a single
    // shared in-flight request by RTK Query's own cache — each `initiate()`
    // always fires its own base-query call, which is what the concurrent-401
    // test below needs.
    protectedAction: builder.mutation<{ ok: boolean }, void>({
      query: () => ({ url: '/protected', method: 'POST' }),
    }),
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
  store.dispatch(
    setCredentials({ accessToken: 'stale-token', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );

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
  store.dispatch(
    setCredentials({ accessToken: 'stale-token', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );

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

test('a 401 from /auth/login does not trigger a silent refresh', async () => {
  const store = buildStore();

  const loginApi = apiClient.injectEndpoints({
    endpoints: (builder) => ({
      login: builder.mutation<{ ok: boolean }, void>({
        query: () => ({ url: '/auth/login', method: 'POST' }),
      }),
    }),
  });

  const fetchMock = vi.fn(async () =>
    jsonResponse(401, { success: false, error: { message: 'Invalid email or password' } }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const result = await store.dispatch(loginApi.endpoints.login.initiate());

  expect(fetchMock).toHaveBeenCalledOnce();
  expect(result.error).toBeTruthy();
  expect(selectAccessToken(store.getState())).toBeNull();
});

test('shares a single in-flight refresh across two concurrent 401s', async () => {
  const store = buildStore();
  store.dispatch(
    setCredentials({ accessToken: 'stale-token', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );

  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    if (url.includes('/auth/refresh')) {
      return jsonResponse(200, { success: true, data: { accessToken: 'fresh-token' } });
    }
    if (url.includes('/protected')) {
      // Any /protected call made with the stale token 401s; once refreshed,
      // retried calls carry the fresh token and succeed. We can't read the
      // Authorization header back off a same-origin Request in this mock
      // cheaply, so key off call count instead: the first two calls are the
      // two concurrent *initial* attempts (both still on the stale token).
      const protectedCallsSoFar = calls.filter((c) => c.includes('/protected')).length;
      if (protectedCallsSoFar <= 2) {
        return jsonResponse(401, { success: false, error: { message: 'Unauthorized' } });
      }
      return jsonResponse(200, { success: true, data: { ok: true } });
    }
    throw new Error(`unexpected fetch call: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const [resultA, resultB] = await Promise.all([
    store.dispatch(testApi.endpoints.protectedAction.initiate()),
    store.dispatch(testApi.endpoints.protectedAction.initiate()),
  ]);

  const refreshCalls = calls.filter((c) => c.includes('/auth/refresh'));
  expect(refreshCalls).toHaveLength(1);
  expect(resultA.data).toEqual({ success: true, data: { ok: true } });
  expect(resultB.data).toEqual({ success: true, data: { ok: true } });
  expect(selectAccessToken(store.getState())).toBe('fresh-token');
});
