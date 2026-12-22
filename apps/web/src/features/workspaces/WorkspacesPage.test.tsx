import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { WorkspacesPage } from './WorkspacesPage';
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

function workspace(id: string, name: string) {
  return {
    id,
    ownerId: 'user-1',
    name,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('lists workspaces returned by the API and creates a new one', async () => {
  let listCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/workspaces') && method === 'GET') {
        listCallCount += 1;
        const items =
          listCallCount === 1
            ? [workspace('1', 'Existing workspace')]
            : [workspace('1', 'Existing workspace'), workspace('2', 'New workspace')];
        return jsonResponse(200, { success: true, data: { items, nextCursor: null } });
      }

      if (url.includes('/workspaces') && method === 'POST') {
        return jsonResponse(201, { success: true, data: workspace('2', 'New workspace') });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces']}>
        <WorkspacesPage />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Existing workspace')).toBeInTheDocument();
  });

  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New workspace' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));

  await waitFor(() => {
    expect(screen.getByText('New workspace')).toBeInTheDocument();
  });

  // The create form resets after a successful submission instead of leaving
  // the just-submitted name sitting in the input.
  expect(screen.getByLabelText('Name')).toHaveValue('');
});

test('deleting a workspace removes it from the list', async () => {
  let listCallCount = 0;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/workspaces') && method === 'GET') {
        listCallCount += 1;
        const items =
          listCallCount === 1
            ? [workspace('1', 'Alpha'), workspace('2', 'Beta')]
            : [workspace('2', 'Beta')];
        return jsonResponse(200, { success: true, data: { items, nextCursor: null } });
      }

      if (url.includes('/workspaces/1') && method === 'DELETE') {
        return jsonResponse(200, { success: true, data: null });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces']}>
        <WorkspacesPage />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  const alphaRow = screen.getByText('Alpha').closest('li')!;
  fireEvent.click(within(alphaRow).getByRole('button', { name: 'Delete' }));

  await waitFor(() => {
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
  });
  expect(screen.getByText('Beta')).toBeInTheDocument();
});

test('shows an error and keeps the workspace listed when delete fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/workspaces') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('1', 'Alpha')], nextCursor: null },
        });
      }

      if (url.includes('/workspaces/1') && method === 'DELETE') {
        return jsonResponse(404, { success: false, error: { message: 'Workspace not found' } });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces']}>
        <WorkspacesPage />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  const alphaRow = screen.getByText('Alpha').closest('li')!;
  const deleteButton = within(alphaRow).getByRole('button', { name: 'Delete' });
  fireEvent.click(deleteButton);

  await waitFor(() => {
    expect(
      within(alphaRow).getByText('Could not delete workspace. Try again.'),
    ).toBeInTheDocument();
  });

  // The failed delete doesn't silently drop the row.
  expect(screen.getByText('Alpha')).toBeInTheDocument();
  // And the button isn't left stuck disabled once the failed request settles.
  expect(deleteButton).not.toBeDisabled();
});

test('shows a clear message when deleting a non-empty workspace is refused', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/workspaces') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('1', 'Alpha')], nextCursor: null },
        });
      }

      if (url.includes('/workspaces/1') && method === 'DELETE') {
        return jsonResponse(409, {
          success: false,
          error: { message: 'Workspace still has notes in it', code: 'WORKSPACE_NOT_EMPTY' },
        });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces']}>
        <WorkspacesPage />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  const alphaRow = screen.getByText('Alpha').closest('li')!;
  fireEvent.click(within(alphaRow).getByRole('button', { name: 'Delete' }));

  await waitFor(() => {
    expect(
      within(alphaRow).getByText('This workspace still has pages in it. Move or trash them first.'),
    ).toBeInTheDocument();
  });
  expect(screen.getByText('Alpha')).toBeInTheDocument();
});

test('shows an error and stays in edit mode when renaming a workspace fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      const method = (
        input instanceof Request ? input.method : (init?.method ?? 'GET')
      ).toUpperCase();

      if (url.includes('/workspaces') && method === 'GET') {
        return jsonResponse(200, {
          success: true,
          data: { items: [workspace('1', 'Alpha')], nextCursor: null },
        });
      }

      if (url.includes('/workspaces/1') && method === 'PATCH') {
        return jsonResponse(400, {
          success: false,
          error: { message: 'Invalid workspace details' },
        });
      }

      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  render(
    <Provider store={buildStore()}>
      <MemoryRouter initialEntries={['/workspaces']}>
        <WorkspacesPage />
      </MemoryRouter>
    </Provider>,
  );

  await waitFor(() => {
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  const alphaRow = screen.getByText('Alpha').closest('li')!;
  fireEvent.click(within(alphaRow).getByRole('button', { name: 'Rename' }));

  const renameInput = within(alphaRow).getByLabelText('Rename Alpha');
  fireEvent.change(renameInput, { target: { value: 'Alpha renamed' } });
  fireEvent.click(within(alphaRow).getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(
      within(alphaRow).getByText('Could not rename workspace. Try again.'),
    ).toBeInTheDocument();
  });

  // Still in edit mode so the user can retry or cancel, instead of silently
  // reverting with no explanation.
  expect(within(alphaRow).getByLabelText('Rename Alpha')).toBeInTheDocument();
});
