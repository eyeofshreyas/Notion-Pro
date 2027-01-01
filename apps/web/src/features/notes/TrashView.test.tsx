import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { TrashView } from './TrashView';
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

function note(overrides: Record<string, unknown> = {}) {
  return {
    id: 'note-1',
    ownerId: 'user-1',
    workspaceId: 'ws-1',
    parentId: null,
    title: 'Trashed note',
    icon: null,
    content: { type: 'doc', content: [] },
    plainText: '',
    tags: [],
    isFavorite: false,
    status: 'trashed',
    contentVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderView() {
  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/ws-1/trash']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/trash" element={<TrashView />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('lists trashed notes and removes one from the list after restoring it', async () => {
  let trashedListCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes') && method === 'GET' && url.includes('status=trashed')) {
        trashedListCallCount += 1;
        const items =
          trashedListCallCount === 1
            ? [
                note({ id: 'note-1', title: 'First trashed' }),
                note({ id: 'note-2', title: 'Second trashed' }),
              ]
            : [note({ id: 'note-2', title: 'Second trashed' })];
        return jsonResponse(200, { success: true, data: { items, nextCursor: null } });
      }

      // TrashView also pokes the sidebar's active-notes cache entry after a
      // successful restore (see TrashView.tsx's handleRestored) so the
      // restored note reappears in the tree without a full reload — not
      // under test here, this just needs a well-formed response.
      if (url.includes('/notes') && method === 'GET' && url.includes('status=active')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }

      if (url.includes('/notes/note-1/restore') && method === 'POST') {
        return jsonResponse(200, {
          success: true,
          data: note({ id: 'note-1', title: 'First trashed', status: 'active' }),
        });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderView();

  await waitFor(() => {
    expect(screen.getByText('First trashed')).toBeInTheDocument();
    expect(screen.getByText('Second trashed')).toBeInTheDocument();
  });

  const firstRow = screen.getByText('First trashed').closest('li')!;
  fireEvent.click(within(firstRow).getByRole('button', { name: 'Restore' }));

  await waitFor(() => {
    expect(screen.queryByText('First trashed')).not.toBeInTheDocument();
  });
  expect(screen.getByText('Second trashed')).toBeInTheDocument();
});

test('refreshes both the active and favorites sidebar caches after a restore', async () => {
  let activeListCallCount = 0;
  let favoritesListCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes') && method === 'GET' && url.includes('status=trashed')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note({ id: 'note-1', title: 'First trashed' })], nextCursor: null },
        });
      }

      // The sidebar's active-tree cache entry — TrashView's restore-success
      // handler should force-refetch this even though nothing here
      // subscribes to it, so a restored note reappears in the tree.
      if (url.includes('/notes') && method === 'GET' && url.includes('status=active')) {
        activeListCallCount += 1;
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }

      // The sidebar's Favorites-section cache entry — must also be
      // force-refetched, since the restored note may have been favorited
      // before it was trashed (the gap this test guards against).
      if (url.includes('/notes') && method === 'GET' && url.includes('isFavorite=true')) {
        favoritesListCallCount += 1;
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }

      if (url.includes('/notes/note-1/restore') && method === 'POST') {
        return jsonResponse(200, {
          success: true,
          data: note({ id: 'note-1', title: 'First trashed', status: 'active' }),
        });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderView();

  await waitFor(() => {
    expect(screen.getByText('First trashed')).toBeInTheDocument();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));

  await waitFor(() => {
    expect(activeListCallCount).toBeGreaterThan(0);
    expect(favoritesListCallCount).toBeGreaterThan(0);
  });
});

test('shows an error and keeps the note listed when restoring fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes') && method === 'GET' && url.includes('status=trashed')) {
        return jsonResponse(200, {
          success: true,
          data: { items: [note({ id: 'note-1', title: 'First trashed' })], nextCursor: null },
        });
      }

      if (url.includes('/notes/note-1/restore') && method === 'POST') {
        return jsonResponse(404, { success: false, error: { message: 'Note not found' } });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderView();

  await waitFor(() => {
    expect(screen.getByText('First trashed')).toBeInTheDocument();
  });

  const row = screen.getByText('First trashed').closest('li')!;
  const restoreButton = within(row).getByRole('button', { name: 'Restore' });
  fireEvent.click(restoreButton);

  await waitFor(() => {
    expect(within(row).getByText('Could not restore note. Try again.')).toBeInTheDocument();
  });

  expect(screen.getByText('First trashed')).toBeInTheDocument();
  expect(restoreButton).not.toBeDisabled();
});

test('shows an empty state when there are no trashed notes', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/notes') && url.includes('status=trashed')) {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  renderView();

  await waitFor(() => {
    expect(screen.getByText('Trash is empty.')).toBeInTheDocument();
  });
});
