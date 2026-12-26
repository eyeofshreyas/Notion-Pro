import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { AskAboutButton } from './AskAboutButton';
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
    scope: { type: 'selected_sources', sourceIds: ['n1'] },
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

// Standing in for the real chat thread route — this suite only needs to
// prove AskAboutButton navigates to the right conversationId, not exercise
// ChatThreadPage itself (same marker-component pattern as ChatLayout.test.tsx).
function ChatThreadRouteTestStub() {
  const { conversationId } = useParams<{ conversationId: string }>();
  return <p>conversationId:{conversationId}</p>;
}

// AskAboutButton renders only the button and reports failure through
// `onError` — it's the host's job to render the error line wherever its own
// layout calls for. This harness mirrors exactly how NoteEditorPage.tsx and
// DocumentsPage.tsx wire it up (local `useState` + the same
// text-red-600 convention), so the tests below exercise the real contract
// instead of a feature AskAboutButton no longer owns.
function Harness() {
  const [hasError, setHasError] = useState(false);
  return (
    <>
      <AskAboutButton workspaceId="w1" sourceType="note" sourceId="n1" onError={setHasError} />
      {hasError && (
        <p className="text-xs text-red-600">Could not start a conversation. Try again.</p>
      )}
    </>
  );
}

function renderButton() {
  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/w1/notes/n1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<Harness />} />
          <Route
            path="/workspaces/:workspaceId/chat/:conversationId"
            element={<ChatThreadRouteTestStub />}
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('creates a conversation scoped to just this source and navigates to its thread', async () => {
  let createBody: unknown;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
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

  renderButton();

  fireEvent.click(screen.getByRole('button', { name: '💬 Ask AI about this' }));

  expect(await screen.findByText('conversationId:c9')).toBeInTheDocument();

  expect(createBody).toEqual({
    workspaceId: 'w1',
    scope: { type: 'selected_sources', sourceIds: ['n1'] },
  });
});

test('shows an inline error if conversation creation fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.includes('/conversations') && method === 'POST') {
        return jsonResponse(502, { success: false, error: { message: 'Bad gateway' } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderButton();

  fireEvent.click(screen.getByRole('button', { name: '💬 Ask AI about this' }));

  expect(await screen.findByText('Could not start a conversation. Try again.')).toBeInTheDocument();

  expect(screen.queryByText(/conversationId:/)).not.toBeInTheDocument();
});
