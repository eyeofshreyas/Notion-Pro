import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { ChatThreadPage } from './ChatThreadPage';
import authReducer from '../../store/authSlice';
import { apiClient } from '../../services/apiClient';
import type { MessageDTO } from '../../services/conversationsApi';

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

function conv(id: string) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'w1',
    title: 'Refund Q',
    scope: { type: 'workspace', sourceIds: [] },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function msg(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  sources: MessageDTO['sources'] = [],
): MessageDTO {
  return {
    id,
    conversationId: 'c1',
    role,
    content,
    sources,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (input instanceof Request ? input.method : (init?.method ?? 'GET')).toUpperCase();
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

async function requestBody(input: RequestInfo | URL): Promise<unknown> {
  return input instanceof Request ? input.clone().json() : undefined;
}

function NoteMarker() {
  const { noteId } = useParams<{ noteId: string }>();
  return <div>note:{noteId}</div>;
}

function renderThread(extraRoutes?: React.ReactNode) {
  const store = buildStore();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/workspaces/w1/chat/c1']}>
        <Routes>
          <Route
            path="/workspaces/:workspaceId/chat/:conversationId"
            element={<ChatThreadPage workspaceId="w1" conversationId="c1" />}
          />
          {extraRoutes}
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const citedMessages = [
  msg('m1', 'user', 'What is the refund window?'),
  msg('m2', 'assistant', 'Annual plans refund within 30 days.', [
    {
      sourceType: 'note',
      sourceId: 'n1',
      chunkId: 'ch1',
      title: 'Refund Policy',
      pageNumber: null,
      excerpt: 'note excerpt',
    },
    {
      sourceType: 'document',
      sourceId: 'd1',
      chunkId: 'ch2',
      title: 'Terms.pdf',
      pageNumber: 4,
      excerpt: 'doc excerpt',
    },
  ]),
];

test('renders existing messages with numbered citation cards below the assistant message', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/conversations/c1')) {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: citedMessages },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderThread();

  expect(await screen.findByText('What is the refund window?')).toBeInTheDocument();
  // Exact match proves the assistant bubble's own text node carries no
  // inline "[1]"/"[2]" marker appended to it.
  expect(screen.getByText('Annual plans refund within 30 days.')).toBeInTheDocument();

  expect(screen.getByText('[1] Refund Policy')).toBeInTheDocument();
  expect(screen.getByText('[2] Terms.pdf (p. 4)')).toBeInTheDocument();
});

test('clicking a note citation navigates to that note; a document citation navigates to the Documents list', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/conversations/c1')) {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: citedMessages },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderThread(
    <>
      <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteMarker />} />
      <Route path="/workspaces/:workspaceId/documents" element={<p>documents list</p>} />
    </>,
  );

  const noteCard = await screen.findByText('[1] Refund Policy');
  await userEvent.click(noteCard);
  expect(await screen.findByText('note:n1')).toBeInTheDocument();
});

test('clicking a document citation navigates to the Documents list', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith('/conversations/c1')) {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: citedMessages },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderThread(
    <>
      <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteMarker />} />
      <Route path="/workspaces/:workspaceId/documents" element={<p>documents list</p>} />
    </>,
  );

  const docCard = await screen.findByText('[2] Terms.pdf (p. 4)');
  await userEvent.click(docCard);
  expect(await screen.findByText('documents list')).toBeInTheDocument();
});

test('sending a question shows the user bubble immediately, then the assistant reply', async () => {
  let resolvePost!: (value: Response) => void;
  const postPromise = new Promise<Response>((resolve) => {
    resolvePost = resolve;
  });
  let getCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.endsWith('/conversations/c1') && method === 'GET') {
        getCallCount += 1;
        const messages =
          getCallCount === 1 ? [] : [msg('m1', 'user', 'Hello'), msg('m2', 'assistant', 'Hi')];
        return jsonResponse(200, { success: true, data: { conversation: conv('c1'), messages } });
      }
      if (url.endsWith('/conversations/c1/messages') && method === 'POST') {
        return postPromise;
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderThread();

  const textarea = await screen.findByRole('textbox', { name: /message/i });
  await userEvent.type(textarea, 'Hello');
  await userEvent.click(screen.getByRole('button', { name: /send/i }));

  expect(screen.getByText('Hello')).toBeInTheDocument();
  expect(screen.getByText(/thinking/i)).toBeInTheDocument();

  resolvePost(
    jsonResponse(200, {
      success: true,
      data: {
        userMessage: msg('m1', 'user', 'Hello'),
        assistantMessage: msg('m2', 'assistant', 'Hi'),
      },
    }),
  );

  expect(await screen.findByText('Hi')).toBeInTheDocument();
  expect(screen.queryByText(/thinking/i)).not.toBeInTheDocument();
});

test('a failed send keeps the user bubble and shows an error with Retry; Retry resends the same content exactly once', async () => {
  let postCallCount = 0;
  let resolveSecondPost!: (value: Response) => void;
  const secondPostPromise = new Promise<Response>((resolve) => {
    resolveSecondPost = resolve;
  });
  const postBodies: unknown[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.endsWith('/conversations/c1') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: [] },
        });
      }
      if (url.endsWith('/conversations/c1/messages') && method === 'POST') {
        postCallCount += 1;
        postBodies.push(await requestBody(input));
        if (postCallCount === 1) {
          return jsonResponse(502, {
            success: false,
            error: { message: 'x', code: 'AI_SERVICE_UNAVAILABLE' },
          });
        }
        return secondPostPromise;
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderThread();

  const textarea = await screen.findByRole('textbox', { name: /message/i });
  await userEvent.type(textarea, 'Hello');
  await userEvent.click(screen.getByRole('button', { name: /send/i }));

  await screen.findByRole('button', { name: /retry/i });
  expect(screen.getByText('Hello')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: /retry/i }));

  // Transitions to 'pending' synchronously on click, before the retried
  // request resolves — proves a second click can't re-fire it.
  expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  expect(screen.getByText(/thinking/i)).toBeInTheDocument();

  resolveSecondPost(
    jsonResponse(200, {
      success: true,
      data: {
        userMessage: msg('m1', 'user', 'Hello'),
        assistantMessage: msg('m2', 'assistant', 'Hi'),
      },
    }),
  );

  await waitFor(() => expect(screen.queryByText(/thinking/i)).not.toBeInTheDocument());

  expect(postCallCount).toBe(2);
  expect(postBodies).toEqual([{ content: 'Hello' }, { content: 'Hello' }]);
});

test('the composer stays disabled but keeps the "Send" label (not "Sending…") during the error state', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.endsWith('/conversations/c1') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: [] },
        });
      }
      if (url.endsWith('/conversations/c1/messages') && method === 'POST') {
        return jsonResponse(502, {
          success: false,
          error: { message: 'x', code: 'AI_SERVICE_UNAVAILABLE' },
        });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderThread();

  const textarea = await screen.findByRole('textbox', { name: /message/i });
  await userEvent.type(textarea, 'Hello');
  await userEvent.click(screen.getByRole('button', { name: /send/i }));

  await screen.findByRole('button', { name: /retry/i });

  // Nothing is actually in flight once the error+Retry banner is showing —
  // only "Sending…" (the `pending` state) should ever read as a send in
  // progress. The composer stays disabled (a separate, deliberate choice),
  // but its label must not lie about a hung request.
  const sendButton = screen.getByRole('button', { name: 'Send' });
  expect(sendButton).toBeDisabled();
  expect(screen.queryByText(/sending…/i)).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: /message/i })).toBeDisabled();
});

test('the composer is disabled while a send is in flight', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.endsWith('/conversations/c1') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { conversation: conv('c1'), messages: [] },
        });
      }
      if (url.endsWith('/conversations/c1/messages') && method === 'POST') {
        return new Promise<Response>(() => {
          // Never resolves — this test only checks the state immediately
          // after Send is clicked.
        });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderThread();

  const textarea = await screen.findByRole('textbox', { name: /message/i });
  await userEvent.type(textarea, 'Hello');
  await userEvent.click(screen.getByRole('button', { name: /send/i }));

  expect(screen.getByRole('textbox', { name: /message/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /send/i })).toBeDisabled();
});
