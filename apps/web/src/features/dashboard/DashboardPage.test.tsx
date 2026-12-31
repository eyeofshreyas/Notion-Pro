import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { DashboardPage } from './DashboardPage';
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

function workspace(id: string, name: string, updatedAt: string) {
  return {
    id,
    ownerId: 'user-1',
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt,
  };
}

function note(id: string, title: string, isFavorite: boolean) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'ws',
    parentId: null,
    title,
    icon: null,
    content: {},
    plainText: '',
    tags: [],
    isFavorite,
    status: 'active',
    contentVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function doc(id: string, title: string, status: 'queued' | 'processing' | 'completed' | 'failed') {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'ws',
    title,
    originalFileName: title,
    mimeType: 'application/pdf',
    sizeBytes: 100,
    status,
    chunkCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function conv(id: string, title: string) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'ws',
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

function NoteRouteMarker() {
  const { workspaceId, noteId } = useParams<{ workspaceId: string; noteId: string }>();
  return (
    <div>
      note:{workspaceId}:{noteId}
    </div>
  );
}

function renderDashboard() {
  return render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/']}>
        <DashboardPage />
      </MemoryRouter>
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('with no workspaces, shows a create-workspace prompt instead of crashing', async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = requestUrl(input);
    if (url.includes('/workspaces')) {
      return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  renderDashboard();

  expect(await screen.findByText(/no workspaces yet/i)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /create one/i })).toHaveAttribute('href', '/workspaces');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('defaults to the most recently updated workspace and loads its sections', async () => {
  const seenUrls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      seenUrls.push(url);
      if (url.includes('/workspaces')) {
        return jsonResponse(200, {
          success: true,
          data: {
            items: [
              workspace('w1', 'Older', '2026-01-01T00:00:00.000Z'),
              workspace('w2', 'Newer', '2026-06-01T00:00:00.000Z'),
            ],
            nextCursor: null,
          },
        });
      }
      if (url.includes('/notes') && url.includes('isFavorite=true')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n2', 'Starred', true)], nextCursor: null },
        });
      }
      if (url.includes('/notes') && url.includes('status=active')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n1', 'Recent note', false)], nextCursor: null },
        });
      }
      if (url.includes('/documents')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [doc('d1', 'report.pdf', 'processing')], nextCursor: null },
        });
      }
      if (url.includes('/conversations')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [conv('c1', 'Tax questions')], nextCursor: null },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderDashboard();

  await waitFor(() => {
    expect(screen.getByLabelText(/active workspace/i)).toHaveValue('w2');
  });
  expect(await screen.findByText('Recent note')).toBeInTheDocument();
  expect(screen.getByText('Starred')).toBeInTheDocument();
  expect(screen.getByText('report.pdf')).toBeInTheDocument();
  expect(screen.getByText(/processing/i)).toBeInTheDocument();
  expect(screen.getByText('Tax questions')).toBeInTheDocument();
  expect(seenUrls.some((url) => url.includes('workspaceId=w1'))).toBe(false);
});

test("switching the workspace selector loads the other workspace's sections, not a mix of both", async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) {
        return jsonResponse(200, {
          success: true,
          data: {
            items: [
              workspace('w1', 'Older', '2026-01-01T00:00:00.000Z'),
              workspace('w2', 'Newer', '2026-06-01T00:00:00.000Z'),
            ],
            nextCursor: null,
          },
        });
      }
      if (
        url.includes('workspaceId=w1') &&
        url.includes('/notes') &&
        url.includes('status=active')
      ) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n0', 'Old note', false)], nextCursor: null },
        });
      }
      if (
        url.includes('workspaceId=w2') &&
        url.includes('/notes') &&
        url.includes('status=active')
      ) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n9', 'W2 only', false)], nextCursor: null },
        });
      }
      // Every other section query (w1's favorites/documents/conversations, and
      // w2's favorites/documents/conversations) is empty.
      return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
    }),
  );

  renderDashboard();

  await waitFor(() => {
    expect(screen.getByLabelText(/active workspace/i)).toHaveValue('w2');
  });
  expect(await screen.findByText('W2 only')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/active workspace/i), { target: { value: 'w1' } });

  expect(await screen.findByText('Old note')).toBeInTheDocument();
  expect(screen.queryByText('W2 only')).not.toBeInTheDocument();
});

test('one section failing to load does not blank the others', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('w1', 'Only', '2026-01-01T00:00:00.000Z')], nextCursor: null },
        });
      }
      if (url.includes('/notes') && url.includes('isFavorite=true')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/notes') && url.includes('status=active')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n1', 'Recent note', false)], nextCursor: null },
        });
      }
      if (url.includes('/documents')) {
        return jsonResponse(500, {
          success: false,
          error: { message: 'boom', code: 'INTERNAL_ERROR' },
        });
      }
      if (url.includes('/conversations')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [conv('c1', 'Tax questions')], nextCursor: null },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderDashboard();

  expect(await screen.findByText('Recent note')).toBeInTheDocument();
  expect(screen.getByText('Tax questions')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
});

test('a section with nothing in it shows its own empty message, independent of the others', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('w1', 'Only', '2026-01-01T00:00:00.000Z')], nextCursor: null },
        });
      }
      if (url.includes('/notes') && url.includes('status=active')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n1', 'Recent note', false)], nextCursor: null },
        });
      }
      // Favorites, documents, conversations all empty.
      return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
    }),
  );

  renderDashboard();

  expect(await screen.findByText('Recent note')).toBeInTheDocument();
  expect(screen.getAllByText(/nothing here yet/i)).toHaveLength(3);
});

test('"+ New note" is disabled with no active workspace, then creates a note and navigates once one is selected', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  const { unmount } = renderDashboard();
  expect(screen.getByRole('button', { name: '+ New note' })).toBeDisabled();
  unmount();
  vi.unstubAllGlobals();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.includes('/workspaces') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('w1', 'Only', '2026-01-01T00:00:00.000Z')], nextCursor: null },
        });
      }
      if (
        method === 'GET' &&
        (url.includes('/notes') || url.includes('/documents') || url.includes('/conversations'))
      ) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/notes') && method === 'POST') {
        return jsonResponse(201, { success: true, data: note('new-id', 'Untitled', false) });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteRouteMarker />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByRole('button', { name: '+ New note' })).not.toBeDisabled();
  });

  fireEvent.click(screen.getByRole('button', { name: '+ New note' }));

  expect(await screen.findByText('note:w1:new-id')).toBeInTheDocument();
});

test('shows a loading state for each section while workspaces are still loading, not a false "nothing here yet"', async () => {
  const neverResolves = new Promise<Response>(() => {
    // Never settles — this test only cares about the state visible before
    // the workspaces request resolves.
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) return neverResolves;
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderDashboard();

  expect(screen.getAllByText('Loading…')).toHaveLength(4);
  expect(screen.queryByText(/nothing here yet/i)).not.toBeInTheDocument();
});

test('a failing workspaces fetch shows an error and a retry, not confidently-empty sections', async () => {
  let callCount = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.includes('/workspaces')) {
        callCount += 1;
        if (callCount === 1) {
          return jsonResponse(500, {
            success: false,
            error: { message: 'boom', code: 'INTERNAL_ERROR' },
          });
        }
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderDashboard();

  expect(await screen.findByRole('alert')).toHaveTextContent(/could not load your workspaces/i);
  expect(screen.queryByText(/nothing here yet/i)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /retry/i }));

  expect(await screen.findByText(/no workspaces yet/i)).toBeInTheDocument();
});

test('a failing "+ New note" shows an inline error instead of failing silently', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.includes('/workspaces') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('w1', 'Only', '2026-01-01T00:00:00.000Z')], nextCursor: null },
        });
      }
      if (
        method === 'GET' &&
        (url.includes('/notes') || url.includes('/documents') || url.includes('/conversations'))
      ) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/notes') && method === 'POST') {
        return jsonResponse(502, {
          success: false,
          error: { message: 'down', code: 'AI_SERVICE_UNAVAILABLE' },
        });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderDashboard();

  await waitFor(() => {
    expect(screen.getByRole('button', { name: '+ New note' })).not.toBeDisabled();
  });

  fireEvent.click(screen.getByRole('button', { name: '+ New note' }));

  expect(await screen.findByText(/could not create note/i)).toBeInTheDocument();
});
