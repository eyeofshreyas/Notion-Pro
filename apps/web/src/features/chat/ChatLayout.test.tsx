import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { ChatLayout } from './ChatLayout';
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

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (input instanceof Request ? input.method : (init?.method ?? 'GET')).toUpperCase();
}

// Standing in for App.tsx's real (private) ChatThreadRoute — this suite only
// needs to prove ChatLayout routes to the right child, not exercise
// ChatThreadPage itself.
function ChatThreadRouteTestStub() {
  const { conversationId } = useParams<{ conversationId: string }>();
  return <p>conversationId:{conversationId}</p>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('renders the conversation list and routes to a thread when a conversation is selected', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/conversations') && url.includes('workspaceId=w1')) {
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
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/chat" element={<ChatLayout />}>
            <Route index element={<p>Select or start a conversation</p>} />
            <Route path=":conversationId" element={<ChatThreadRouteTestStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Refund Q')).toBeInTheDocument();
    expect(screen.getByText('Pricing')).toBeInTheDocument();
  });
  expect(screen.getByText('Select or start a conversation')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('link', { name: 'Refund Q' }));

  expect(await screen.findByText('conversationId:c1')).toBeInTheDocument();
});

// Regression test for the exact nesting depth that matters: ChatLayout is
// the element for the parent `chat` route, and ConversationList's
// delete-active-conversation handler navigates to an ABSOLUTE path for that
// reason (see the comment next to it in ConversationList.tsx). A flat,
// non-nested route tree can't catch a regression back to a relative
// `navigate('..')`, since both resolve to the same place one level up —
// this test renders the real parent/child nesting so a relative navigate
// would land one level too far up (the bare workspace page) instead of the
// chat index.
test('deleting the currently-open conversation under the real nested chat routes lands on the chat index', async () => {
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && url.includes('workspaceId=w1') && method === 'GET') {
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
          <Route path="/workspaces/:workspaceId/chat" element={<ChatLayout />}>
            <Route index element={<p>Select or start a conversation</p>} />
            <Route path=":conversationId" element={<ChatThreadRouteTestStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Refund Q')).toBeInTheDocument();
  });
  expect(screen.getByText('conversationId:c1')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Delete Refund Q' }));

  await waitFor(() => {
    expect(screen.getByText('Select or start a conversation')).toBeInTheDocument();
  });
});

// Regression test for the cache-refresh bug: conversationsApi has no cache
// tags, and ConversationList stays mounted across the `chat` ->
// `chat/:conversationId` navigation that follows a create, so nothing else
// ever refetches the list. The existing "New chat" tests in
// ConversationList.test.tsx use a flat route tree where a marker route
// replaces ConversationList on navigation, so they never observe the
// sidebar's post-create state — this renders the real nested structure
// (same shape as the delete test above) specifically to catch that.
test('creating a conversation through the full New chat flow shows it in the sidebar, under real route nesting', async () => {
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/conversations') && url.includes('workspaceId=w1') && method === 'GET') {
        getCallCount += 1;
        if (getCallCount === 1) {
          return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
        }
        return jsonResponse(200, {
          success: true,
          data: { items: [conv('c9', 'New conversation')], nextCursor: null },
        });
      }
      if (url.includes('/conversations') && method === 'POST') {
        return jsonResponse(201, { success: true, data: conv('c9', 'New conversation') });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/chat" element={<ChatLayout />}>
            <Route index element={<p>Select or start a conversation</p>} />
            <Route path=":conversationId" element={<ChatThreadRouteTestStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();
  });

  await userEvent.click(screen.getByRole('button', { name: 'New chat' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Start chat' }));

  expect(await screen.findByText('conversationId:c9')).toBeInTheDocument();
  expect(screen.getByText('New conversation')).toBeInTheDocument();
  expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
});
