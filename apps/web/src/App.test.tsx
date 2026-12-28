import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

test('renders the dashboard at / when authenticated', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/auth/me')) {
        return jsonResponse(200, { success: true, data: { id: '1', name: 'A', email: 'a@b.com' } });
      }
      if (url.includes('/workspaces')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildAuthenticatedStore()}>
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
  expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
  expect(await screen.findByText(/no workspaces yet/i)).toBeInTheDocument();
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

function conv(id: string, title: string) {
  return {
    id,
    ownerId: '1',
    workspaceId: 'w1',
    title,
    scope: { type: 'workspace', sourceIds: [] },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (input instanceof Request ? input.method : (init?.method ?? 'GET')).toUpperCase();
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

test("switching conversations while a send is still pending in the first one doesn't leak that pending state into the second", async () => {
  const postPromise = new Promise<Response>(() => {
    // Never resolves — this test only cares about state visible before the
    // send settles.
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && url.includes('workspaceId=w1') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [conv('c1', 'Refund Q'), conv('c2', 'Pricing')], nextCursor: null },
        });
      }
      if (url.endsWith('/conversations/c1') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1', 'Refund Q'), messages: [] },
        });
      }
      if (url.endsWith('/conversations/c2') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c2', 'Pricing'), messages: [] },
        });
      }
      if (url.endsWith('/conversations/c1/messages') && method === 'POST') {
        return postPromise;
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildAuthenticatedStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat/c1']}>
        <App />
      </MemoryRouter>
    </Provider>,
  );

  const textarea = await screen.findByRole('textbox', { name: /message/i });
  await userEvent.type(textarea, 'Hello');
  await userEvent.click(screen.getByRole('button', { name: /send/i }));

  expect(screen.getByText('Hello')).toBeInTheDocument();
  expect(screen.getByText(/thinking/i)).toBeInTheDocument();

  await waitFor(() => {
    expect(screen.getByText('Pricing')).toBeInTheDocument();
  });
  await userEvent.click(screen.getByRole('link', { name: 'Pricing' }));

  await screen.findByRole('textbox', { name: /message/i });
  expect(screen.queryByText('Hello')).not.toBeInTheDocument();
  expect(screen.queryByText(/thinking/i)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send' })).not.toHaveTextContent(/sending/i);
});
