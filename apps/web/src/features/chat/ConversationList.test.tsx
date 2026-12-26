import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { ConversationList } from './ConversationList';
import authReducer from '../../store/authSlice';
import { apiClient } from '../../services/apiClient';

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

function conv(id: string, title: string) {
  return {
    id,
    ownerId: 'user-1',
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

function ThreadMarker() {
  const { conversationId } = useParams<{ conversationId: string }>();
  return <div>conversationId:{conversationId}</div>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('lists conversations and highlights the one that matches the current route', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/conversations') && url.includes('workspaceId=w1')) {
        // Regression guard: without an explicit `limit=100`, the server
        // defaults to 20 — would silently truncate the list with no sign
        // anything was cut off.
        expect(url).toContain('limit=100');
        return jsonResponse(200, {
          success: true,
          data: { items: [conv('c1', 'Refund Q'), conv('c2', 'Pricing')], nextCursor: null },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat/c1']}>
        <Routes>
          <Route
            path="/workspaces/:workspaceId/chat/:conversationId"
            element={<ConversationList workspaceId="w1" />}
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Refund Q')).toBeInTheDocument();
    expect(screen.getByText('Pricing')).toBeInTheDocument();
  });

  const c1Link = screen.getByRole('link', { name: 'Refund Q' });
  const c2Link = screen.getByRole('link', { name: 'Pricing' });
  expect(c1Link).toHaveAttribute('aria-current', 'page');
  expect(c2Link).not.toHaveAttribute('aria-current', 'page');
});

test('shows "No conversations yet" when the list is empty', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/conversations')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <ConversationList workspaceId="w1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();
  });
});

test('"New chat" creates a workspace-scoped conversation and navigates to it', async () => {
  let createBody: unknown;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && method === 'GET') {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/conversations') && method === 'POST') {
        createBody =
          input instanceof Request
            ? await input.clone().json()
            : JSON.parse((init?.body as string) ?? '{}');
        return jsonResponse(201, { success: true, data: conv('c9', 'New conversation') });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <Routes>
          <Route
            path="/workspaces/:workspaceId/chat"
            element={<ConversationList workspaceId="w1" />}
          />
          <Route path="/workspaces/:workspaceId/chat/:conversationId" element={<ThreadMarker />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole('button', { name: 'New chat' }));

  const startChatButton = await screen.findByRole('button', { name: 'Start chat' });
  fireEvent.click(startChatButton);

  await waitFor(() => {
    expect(screen.getByText('conversationId:c9')).toBeInTheDocument();
  });

  expect(createBody).toEqual({ workspaceId: 'w1' });
});

test('deletes a conversation and removes it from the list', async () => {
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && method === 'GET') {
        getCallCount += 1;
        if (getCallCount === 1) {
          return jsonResponse(200, {
            success: true,
            data: { items: [conv('c1', 'Refund Q')], nextCursor: null },
          });
        }
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/conversations/c1') && method === 'DELETE') {
        return jsonResponse(200, { success: true, data: { deleted: true } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <ConversationList workspaceId="w1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Refund Q')).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Delete Refund Q' }));

  await waitFor(() => {
    expect(screen.queryByText('Refund Q')).not.toBeInTheDocument();
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();
  });
});

test('deleting the conversation currently open in the thread navigates back to the chat index', async () => {
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && method === 'GET') {
        getCallCount += 1;
        if (getCallCount === 1) {
          return jsonResponse(200, {
            success: true,
            data: { items: [conv('c1', 'Refund Q')], nextCursor: null },
          });
        }
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/conversations/c1') && method === 'DELETE') {
        return jsonResponse(200, { success: true, data: { deleted: true } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat/c1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/chat" element={<p>chat index</p>} />
          <Route
            path="/workspaces/:workspaceId/chat/:conversationId"
            element={<ConversationList workspaceId="w1" />}
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Refund Q')).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Delete Refund Q' }));

  await waitFor(() => {
    expect(screen.getByText('chat index')).toBeInTheDocument();
  });
});

test('shows an inline error with Retry when the list fails to load', async () => {
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/conversations')) {
        getCallCount += 1;
        if (getCallCount === 1) {
          return jsonResponse(502, {
            success: false,
            error: { message: 'x', code: 'AI_SERVICE_UNAVAILABLE' },
          });
        }
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <ConversationList workspaceId="w1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Could not load conversations. Try again.')).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

  await waitFor(() => {
    expect(getCallCount).toBe(2);
  });
});
