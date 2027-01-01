import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { NoteEditorPage } from './NoteEditorPage';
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

const DOC_WITH_HELLO = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
};

function note(overrides: Record<string, unknown> = {}) {
  return {
    id: 'note-1',
    ownerId: 'user-1',
    workspaceId: 'workspace-1',
    parentId: null,
    title: 'My note',
    icon: null,
    content: DOC_WITH_HELLO,
    plainText: 'Hello',
    tags: [],
    isFavorite: false,
    status: 'active',
    contentVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// fetchBaseQuery hands fetch a pre-built `Request` (body already baked into
// it as a stream), not a separate `init.body` string — read it back off the
// Request itself rather than `init`.
async function readJsonBody(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  if (input instanceof Request) {
    return input.clone().json();
  }
  return JSON.parse((init?.body as string) ?? '{}');
}

function renderPage() {
  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/notes/note-1']}>
        <Routes>
          <Route path="/notes/:noteId" element={<NoteEditorPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

// Drives an edit through TipTap's own commands API, exactly like
// NoteEditor.test.tsx — jsdom's contentEditable doesn't reliably support the
// browser input pipeline ProseMirror depends on, so this is the supported
// way to exercise a real content change here.
async function editNoteContent() {
  const editorNode = (await screen.findByText('Hello')).closest('.ProseMirror') as HTMLElement & {
    editor?: import('@tiptap/core').Editor;
  };
  const editor = editorNode.editor!;
  editor.commands.insertContentAt(editor.state.doc.content.size, ' world');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shows the conflict message when a content save is rejected with NOTE_CONFLICT', async () => {
  const patchBodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        patchBodies.push(await readJsonBody(input, init));
        return jsonResponse(409, {
          success: false,
          error: {
            code: 'NOTE_CONFLICT',
            message: 'Note has been modified since it was last loaded',
          },
        });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();
  await editNoteContent();

  await waitFor(
    () => {
      expect(
        screen.getByText('This page changed elsewhere — reload to continue editing'),
      ).toBeInTheDocument();
    },
    { timeout: 3000 },
  );

  // The content save is the only one that can conflict — it must carry
  // the version check.
  expect(patchBodies[0]).toMatchObject({ contentVersion: 1 });
}, 10000);

test('shows a generic error, not the conflict message, when a content save fails for another reason', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        return jsonResponse(500, { success: false, error: { message: 'Internal server error' } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();
  await editNoteContent();

  await waitFor(
    () => {
      expect(screen.getByText('Could not save changes. Try again.')).toBeInTheDocument();
    },
    { timeout: 3000 },
  );

  // Verify error has role="alert" for screen reader announcement
  const errorElement = screen.getByRole('alert');
  expect(errorElement).toHaveTextContent('Could not save changes. Try again.');

  expect(
    screen.queryByText('This page changed elsewhere — reload to continue editing'),
  ).not.toBeInTheDocument();
}, 10000);

test('autosaves a title-only edit without content or contentVersion in the request body', async () => {
  const patchBodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        const body = await readJsonBody(input, init);
        patchBodies.push(body);
        return jsonResponse(200, { success: true, data: { ...note(), ...(body as object) } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();
  const titleInput = await screen.findByLabelText('Note title');
  fireEvent.change(titleInput, { target: { value: 'Renamed note' } });

  await waitFor(
    () => {
      expect(patchBodies.length).toBeGreaterThan(0);
    },
    { timeout: 3000 },
  );

  expect(patchBodies[0]).toEqual({ title: 'Renamed note' });
}, 10000);

test('renaming a note refreshes the sidebar lists so the new title shows up there', async () => {
  let sidebarRefreshCount = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        const body = (await readJsonBody(input, init)) as Record<string, unknown>;
        return jsonResponse(200, { success: true, data: { ...note(), ...body } });
      }
      if (url.includes('/notes') && method === 'GET' && url.includes('workspaceId=workspace-1')) {
        // The sidebar's active-tree/favorites/trashed cache entries, refreshed
        // after the title save settles.
        sidebarRefreshCount += 1;
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/workspace-1/notes/note-1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteEditorPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  const titleInput = await screen.findByLabelText('Note title');
  fireEvent.change(titleInput, { target: { value: 'Renamed note' } });

  await waitFor(
    () => {
      expect(sidebarRefreshCount).toBeGreaterThan(0);
    },
    { timeout: 3000 },
  );
}, 10000);

test('adds and removes a tag, calling updateNote with the tags field', async () => {
  const patchBodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        const body = (await readJsonBody(input, init)) as Record<string, unknown>;
        patchBodies.push(body);
        return jsonResponse(200, { success: true, data: { ...note(), ...body } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();

  const tagInput = await screen.findByLabelText('Add tag');
  fireEvent.change(tagInput, { target: { value: 'ideas' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));

  await waitFor(() => {
    expect(screen.getByText('ideas')).toBeInTheDocument();
  });
  expect(patchBodies[0]).toEqual({ tags: ['ideas'] });

  fireEvent.click(screen.getByRole('button', { name: 'Remove tag ideas' }));

  await waitFor(() => {
    expect(screen.queryByText('ideas')).not.toBeInTheDocument();
  });
  expect(patchBodies[1]).toEqual({ tags: [] });
});

test('renders the Ask AI about this shortcut for the loaded note', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/workspace-1/notes/note-1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteEditorPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  expect(await screen.findByRole('button', { name: 'Ask AI about this' })).toBeInTheDocument();
});

test('shows an inline error below the button row when starting a conversation fails, without navigating', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/conversations') && method === 'POST') {
        return jsonResponse(502, { success: false, error: { message: 'Bad gateway' } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/workspace-1/notes/note-1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteEditorPage />} />
          <Route
            path="/workspaces/:workspaceId/chat/:conversationId"
            element={<p>chat thread</p>}
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  const askButton = await screen.findByRole('button', { name: 'Ask AI about this' });
  fireEvent.click(askButton);

  const errorMessage = await screen.findByText('Could not start a conversation. Try again.');
  // Same below-the-row placement as favoriteError/archiveError/trashError —
  // not a sibling of the button inside the button row's own flex container.
  expect(askButton.closest('.flex.shrink-0.gap-2')).not.toContainElement(errorMessage);
  expect(screen.queryByText('chat thread')).not.toBeInTheDocument();
});

test('toggles the favorite star and reflects the saved state', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note({ isFavorite: false }) });
      }
      if (url.includes('/notes/note-1/favorite') && method === 'POST') {
        return jsonResponse(200, { success: true, data: note({ isFavorite: true }) });
      }
      if (url.includes('/notes') && method === 'GET') {
        // The post-toggle sidebar-cache refresh — not under test here.
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();

  const favoriteButton = await screen.findByRole('button', { name: '☆ Favorite' });
  fireEvent.click(favoriteButton);

  await waitFor(() => {
    expect(screen.getByRole('button', { name: '★ Favorited' })).toBeInTheDocument();
  });
});

test('picking an icon from the picker saves it and reflects the saved state', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note({ icon: null }) });
      }
      if (url.includes('/notes/note-1') && method === 'PATCH') {
        const body = await readJsonBody(input, init);
        return jsonResponse(200, {
          success: true,
          data: note({ icon: (body as { icon: string }).icon }),
        });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPage();

  const addIconButton = await screen.findByRole('button', { name: 'Add page icon' });
  fireEvent.click(addIconButton);

  const bookChoice = await screen.findByRole('button', { name: 'Use 📚 as the page icon' });
  fireEvent.click(bookChoice);

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Change page icon' })).toHaveTextContent('📚');
  });
  // The picker closes after a pick instead of staying open.
  expect(screen.queryByRole('button', { name: 'Use 📚 as the page icon' })).not.toBeInTheDocument();
});

test('archiving a note navigates back to the workspace root', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/notes/note-1') && method === 'GET') {
        return jsonResponse(200, { success: true, data: note() });
      }
      if (url.includes('/notes/note-1/archive') && method === 'POST') {
        return jsonResponse(200, { success: true, data: { ...note(), status: 'archived' } });
      }
      if (url.includes('/notes') && method === 'GET') {
        // The post-archive sidebar-cache refresh — not under test here.
        return jsonResponse(200, { success: true, data: { items: [], nextCursor: null } });
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces/workspace-1/notes/note-1']}>
        <Routes>
          <Route path="/workspaces/:workspaceId" element={<p>Workspace root</p>} />
          <Route path="/workspaces/:workspaceId/notes/:noteId" element={<NoteEditorPage />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  const archiveButton = await screen.findByRole('button', { name: 'Archive' });
  fireEvent.click(archiveButton);

  await waitFor(() => {
    expect(screen.getByText('Workspace root')).toBeInTheDocument();
  });
});
