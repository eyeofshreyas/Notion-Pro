import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { NotesSidebar } from './NotesSidebar';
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

function note(id: string, title: string, parentId: string | null) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'ws-1',
    parentId,
    title,
    content: { type: 'doc', content: [] },
    plainText: '',
    tags: [],
    isFavorite: false,
    status: 'active',
    contentVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function NoteRouteMarker() {
  const { noteId } = useParams<{ noteId: string }>();
  return <div>note:{noteId}</div>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('renders a nested tree with children under their parent', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/notes') && url.includes('workspaceId=ws-1')) {
        return jsonResponse(200, {
          success: true,
          data: {
            items: [note('p', 'Parent', null), note('c', 'Child', 'p')],
            nextCursor: null,
          },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/ws-1']}>
        <NotesSidebar workspaceId="ws-1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Parent')).toBeInTheDocument();
    expect(screen.getByText('Child')).toBeInTheDocument();
  });

  // Child only appears inside Parent's own subtree, not as a sibling root.
  const parentItem = screen.getByText('Parent').closest('li')!;
  expect(within(parentItem).getByText('Child')).toBeInTheDocument();
});

test('renders a note whose parent is missing from the active list as a root', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes('/notes') && url.includes('workspaceId=ws-1')) {
        // 'orphan' has parentId 'missing-parent', which is NOT itself present
        // in this active-notes response (e.g. it was trashed/archived, which
        // doesn't cascade to children). The sidebar must still show 'orphan'.
        return jsonResponse(200, {
          success: true,
          data: {
            items: [note('orphan', 'Orphan', 'missing-parent')],
            nextCursor: null,
          },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/ws-1']}>
        <NotesSidebar workspaceId="ws-1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Orphan')).toBeInTheDocument();
  });

  // Rendered as a top-level item, same list as any other root.
  const rootList = screen.getByText('Orphan').closest('ul');
  expect(rootList?.parentElement?.tagName).toBe('NAV');
});

test('renders favorited notes flat in a Favorites section and links to Trash', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();

      if (url.includes('/notes') && url.includes('isFavorite=true')) {
        return jsonResponse(200, {
          success: true,
          data: {
            items: [{ ...note('fav', 'Favorite child', 'p'), isFavorite: true }],
            nextCursor: null,
          },
        });
      }
      if (url.includes('/notes') && url.includes('workspaceId=ws-1')) {
        return jsonResponse(200, {
          success: true,
          data: {
            items: [
              note('p', 'Parent', null),
              { ...note('fav', 'Favorite child', 'p'), isFavorite: true },
            ],
            nextCursor: null,
          },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/ws-1']}>
        <NotesSidebar workspaceId="ws-1" />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Favorites')).toBeInTheDocument();
  });

  // The favorited note appears flat under "Favorites", not just nested
  // under its parent in the main tree.
  const favoritesHeading = screen.getByText('Favorites');
  const favoritesSection = favoritesHeading.parentElement!;
  expect(within(favoritesSection).getByText('Favorite child')).toBeInTheDocument();

  expect(screen.getByRole('link', { name: 'Trash' })).toHaveAttribute(
    'href',
    '/workspaces/ws-1/trash',
  );
});

test('clicking "+ New page" creates a note and navigates to it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes') && method === 'GET') {
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      if (url.includes('/notes') && method === 'POST') {
        return jsonResponse(201, { success: true, data: note('new-id', 'Untitled', null) });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/ws-1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId" element={<NotesSidebar workspaceId="ws-1" />} />
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteRouteMarker />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByRole('button', { name: '+ New page' })).not.toBeDisabled();
  });

  fireEvent.click(screen.getByRole('button', { name: '+ New page' }));

  await waitFor(() => {
    expect(screen.getByText('note:new-id')).toBeInTheDocument();
  });
});
