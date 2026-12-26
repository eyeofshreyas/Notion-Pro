import { render, screen, waitFor } from '@testing-library/react';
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
