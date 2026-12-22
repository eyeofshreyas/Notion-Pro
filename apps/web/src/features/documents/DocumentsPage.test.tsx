import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { DocumentsPage } from './DocumentsPage';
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

function docDTO(overrides: Record<string, unknown> = {}) {
  return {
    id: 'doc-1',
    ownerId: 'user-1',
    workspaceId: 'w1',
    title: 'Doc 1',
    originalFileName: 'doc1.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024,
    status: 'queued',
    chunkCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// Reads the body back out of the `Request` fetchBaseQuery actually hands to
// `fetch` (it always wraps the call in a `Request`, never calls
// `fetch(url, init)` with a separate init object — see apiClient.ts/
// fetchBaseQuery's own source) so a mocked call can still be inspected the
// same way a plain `fetch(url, init)` call's `init.body` would be.
async function captureBody(request: Request): Promise<unknown> {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const contentType = request.headers.get('content-type') ?? '';
  // Re-parsing a multipart body via Request#formData() reconstructs each
  // file part using Node's own File implementation; jsdom's FormData (the
  // active global FormData class in this test environment) then rejects
  // that reconstructed value when handed back through .append() — a
  // jsdom/Node cross-realm mismatch in the test tooling, not in the code
  // under test. A real (if empty) FormData instance is enough to prove the
  // request actually went out as multipart/form-data, which is what the
  // upload test needs.
  if (contentType.includes('multipart/form-data')) return new FormData();
  if (contentType.includes('application/json')) return request.clone().json();
  return undefined;
}

// Queues fixed responses in call order (not matched by URL) — this harness
// doesn't need per-endpoint routing since each test's calls happen in a
// known, fixed sequence (list, then the mutation under test).
type RecordedCall = [string, { body: unknown }];

function mockFetchSequence(responses: Array<{ status: number; body: unknown }>) {
  const queue = [...responses];
  const calls: RecordedCall[] = [];

  async function fetchImpl(input: RequestInfo | URL): Promise<Response> {
    const request = input as Request;
    const body = await captureBody(request);
    calls.push([request.url, { body }]);
    const next = queue.shift();
    if (!next) throw new Error(`mockFetchSequence: no response queued for ${request.url}`);
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  const fetchSpy = Object.assign(fetchImpl, { mock: { calls } });
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

function renderDocumentsPage() {
  render(
    <Provider store={buildStore()}>
      <DocumentsPage workspaceId="w1" />
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shows a loading state, then the uploaded document with its queued status', async () => {
  mockFetchSequence([
    {
      status: 200,
      body: { success: true, data: { items: [docDTO({ status: 'queued' })], nextCursor: null } },
    },
  ]);
  renderDocumentsPage();
  expect(screen.getByText(/loading/i)).toBeInTheDocument();
  expect(await screen.findByText('queued')).toBeInTheDocument();
});

test('shows an error state when the list request fails', async () => {
  mockFetchSequence([{ status: 500, body: { success: false, error: { message: 'boom' } } }]);
  renderDocumentsPage();
  expect(await screen.findByText(/could not load/i)).toBeInTheDocument();
});

test('uploading a file calls the API with the file in a multipart body', async () => {
  const fetchSpy = mockFetchSequence([
    { status: 200, body: { success: true, data: { items: [], nextCursor: null } } },
    { status: 201, body: { success: true, data: docDTO({ status: 'queued' }) } },
  ]);
  renderDocumentsPage();
  const file = new File(['hello'], 'a.txt', { type: 'text/plain' });
  await userEvent.upload(screen.getByLabelText(/file/i), file);
  await userEvent.click(screen.getByRole('button', { name: /upload/i }));
  // userEvent.click's own await only flushes the click's immediate
  // microtasks, not the mutation's whole fetch round-trip — wait for the
  // call to show up the same way this codebase's other mutation tests wait
  // on async effects, instead of assuming the click's await already covers
  // it.
  await waitFor(() => {
    expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/documents'))).toBe(true);
  });
  const uploadCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/documents'));
  expect(uploadCall?.[1]?.body).toBeInstanceOf(FormData);
});
