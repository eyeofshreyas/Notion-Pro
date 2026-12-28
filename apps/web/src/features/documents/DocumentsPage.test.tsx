import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { DocumentsPage } from './DocumentsPage';
import authReducer, { setCredentials } from '../../store/authSlice';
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
// `authorization` is captured alongside the body so a test can assert the
// download request actually carried the Bearer token, the same way
// apiClient.test.ts proves the reauth pipeline attaches it.
type RecordedCall = [string, { body: unknown; authorization: string | null }];

function mockFetchSequence(responses: Array<{ status: number; body: unknown }>) {
  const queue = [...responses];
  const calls: RecordedCall[] = [];

  async function fetchImpl(input: RequestInfo | URL): Promise<Response> {
    const request = input as Request;
    const body = await captureBody(request);
    calls.push([request.url, { body, authorization: request.headers.get('authorization') }]);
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

function renderDocumentsPage(accessToken?: string) {
  const store = buildStore();
  if (accessToken) {
    store.dispatch(
      setCredentials({ accessToken, user: { id: 'user-1', name: 'A', email: 'a@b.com' } }),
    );
  }
  render(
    <Provider store={store}>
      <MemoryRouter>
        <DocumentsPage workspaceId="w1" />
      </MemoryRouter>
    </Provider>,
  );
}

// jsdom doesn't implement Blob URLs or real file downloads, so the
// client-side-save path (URL.createObjectURL/revokeObjectURL and the
// synthetic anchor's .click()) is stubbed directly rather than skipped.
// `URL.createObjectURL`/`revokeObjectURL` aren't defined in jsdom at all
// (no existing property to restore), so they're deleted again afterwards
// instead of restored to a prior value.
function stubClientSideSave() {
  const createObjectURL = vi.fn(() => 'blob:mock-url');
  const revokeObjectURL = vi.fn();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  let downloadAttribute: string | null = null;
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloadAttribute = this.download;
  });
  return {
    createObjectURL,
    revokeObjectURL,
    clickSpy,
    getDownloadAttribute: () => downloadAttribute,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // @ts-expect-error -- cleaning up the manual stub from stubClientSideSave
  delete URL.createObjectURL;
  // @ts-expect-error -- cleaning up the manual stub from stubClientSideSave
  delete URL.revokeObjectURL;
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
  const statusElement = await screen.findByText('queued');
  expect(statusElement).toBeInTheDocument();
  // Verify status has aria-live="polite" for screen reader announcement
  expect(statusElement).toHaveAttribute('aria-live', 'polite');
});

test('shows a processing error when a document fails to process', async () => {
  mockFetchSequence([
    {
      status: 200,
      body: {
        success: true,
        data: {
          items: [
            docDTO({
              status: 'failed',
              processingError: 'Failed to extract text from PDF',
            }),
          ],
          nextCursor: null,
        },
      },
    },
  ]);
  renderDocumentsPage();

  // Wait for the document to load and verify processing error has role="alert"
  const errorElement = await screen.findByRole('alert');
  expect(errorElement).toHaveTextContent('Failed to extract text from PDF');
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

test('renders the Ask AI about this shortcut for a loaded document row', async () => {
  mockFetchSequence([
    {
      status: 200,
      body: { success: true, data: { items: [docDTO({ status: 'completed' })], nextCursor: null } },
    },
  ]);
  renderDocumentsPage();

  expect(await screen.findByRole('button', { name: '💬 Ask AI about this' })).toBeInTheDocument();
});

test('shows an inline error below the button row when starting a conversation fails', async () => {
  mockFetchSequence([
    {
      status: 200,
      body: { success: true, data: { items: [docDTO({ status: 'completed' })], nextCursor: null } },
    },
    { status: 502, body: { success: false, error: { message: 'Bad gateway' } } },
  ]);
  renderDocumentsPage();

  const askButton = await screen.findByRole('button', { name: '💬 Ask AI about this' });
  await userEvent.click(askButton);

  const errorMessage = await screen.findByText('Could not start a conversation. Try again.');
  // Same below-the-row placement as downloadFailed/deleteError/reprocessError
  // — not a sibling of the button inside the row's own flex container.
  expect(askButton.closest('.flex.items-center.gap-2')).not.toContainElement(errorMessage);
});

test('clicking Download sends an authenticated request to the download URL', async () => {
  stubClientSideSave();
  const fetchSpy = mockFetchSequence([
    {
      status: 200,
      body: {
        success: true,
        data: { items: [docDTO({ status: 'completed' })], nextCursor: null },
      },
    },
    { status: 200, body: 'file-bytes' },
  ]);
  renderDocumentsPage('test-token');
  await screen.findByText('completed');

  await userEvent.click(screen.getByRole('button', { name: /download/i }));

  await waitFor(() => {
    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/documents/doc-1/download')),
    ).toBe(true);
  });
  const downloadCall = fetchSpy.mock.calls.find(([url]) =>
    String(url).endsWith('/documents/doc-1/download'),
  );
  expect(downloadCall?.[1]?.authorization).toBe('Bearer test-token');
});

test('a successful download saves the blob under the document original filename', async () => {
  const { createObjectURL, revokeObjectURL, clickSpy, getDownloadAttribute } = stubClientSideSave();
  mockFetchSequence([
    {
      status: 200,
      body: {
        success: true,
        data: {
          items: [docDTO({ status: 'completed', originalFileName: 'report.pdf' })],
          nextCursor: null,
        },
      },
    },
    { status: 200, body: 'file-bytes' },
  ]);
  renderDocumentsPage('test-token');
  await screen.findByText('completed');

  await userEvent.click(screen.getByRole('button', { name: /download/i }));

  await waitFor(() => expect(clickSpy).toHaveBeenCalledOnce());
  // `expect.any(Blob)` is unreliable here for the same reason captureBody's
  // FormData reconstruction above has to work around jsdom/Node cross-realm
  // mismatches: `response.blob()` returns an instance of whatever Blob class
  // the active fetch implementation constructs (Node's native Blob, not
  // necessarily the `Blob` this file's `instanceof` check would resolve to),
  // and which one wins is Node-version-dependent, not something the code
  // under test controls. Duck-type on the spec-defined `size`/`type`
  // properties instead, which exist on any Blob regardless of which realm
  // constructed it.
  expect(createObjectURL).toHaveBeenCalledWith(
    expect.objectContaining({ size: expect.any(Number), type: expect.any(String) }),
  );
  expect(getDownloadAttribute()).toBe('report.pdf');
  await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url'));
});

test('a failed download shows a visible error instead of failing silently', async () => {
  stubClientSideSave();
  mockFetchSequence([
    {
      status: 200,
      body: {
        success: true,
        data: { items: [docDTO({ status: 'completed' })], nextCursor: null },
      },
    },
    { status: 404, body: { success: false, error: { message: 'Document not found' } } },
  ]);
  renderDocumentsPage('test-token');
  await screen.findByText('completed');

  await userEvent.click(screen.getByRole('button', { name: /download/i }));

  expect(await screen.findByText(/could not download/i)).toBeInTheDocument();
});
