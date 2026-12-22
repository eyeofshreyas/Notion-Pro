import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import App from './App';
import authReducer, { setCredentials } from './store/authSlice';
import { apiClient } from './services/apiClient';

function buildStore() {
  return configureStore({
    reducer: {
      auth: authReducer,
      [apiClient.reducerPath]: apiClient.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(apiClient.middleware),
  });
}

function buildAuthenticatedStore() {
  const store = buildStore();
  store.dispatch(
    setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );
  return store;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('renders the app heading at / when authenticated', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      jsonResponse(200, { success: true, data: { id: '1', name: 'A', email: 'a@b.com' } }),
    ),
  );

  render(
    <Provider store={buildAuthenticatedStore()}>
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
  expect(await screen.findByRole('heading', { name: 'Notion Pro' })).toBeInTheDocument();
});

test('visiting /login does not bootstrap a session via a stale refresh cookie', async () => {
  // Unauthenticated store (no access token) but the browser still holds a
  // stale, otherwise-valid refresh cookie from a previous user — simulated
  // by having /auth/me and /auth/refresh both "succeed" if called at all.
  // If App skips the bootstrap correctly on /login, neither endpoint is
  // ever hit.
  const fetchMock = vi.fn(async () =>
    jsonResponse(200, { success: true, data: { id: '1', name: 'Stale User', email: 's@b.com' } }),
  );
  vi.stubGlobal('fetch', fetchMock);

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/login']}>
        <App />
      </MemoryRouter>
    </Provider>,
  );

  expect(await screen.findByRole('button', { name: /log in/i })).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});
