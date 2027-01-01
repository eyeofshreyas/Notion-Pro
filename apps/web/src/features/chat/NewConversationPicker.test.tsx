import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { NewConversationPicker } from './NewConversationPicker';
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

function note(id: string, title: string) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'w1',
    parentId: null,
    title,
    icon: null,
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

function doc(id: string, title: string) {
  return {
    id,
    ownerId: 'user-1',
    workspaceId: 'w1',
    title,
    originalFileName: title,
    mimeType: 'application/pdf',
    sizeBytes: 1024,
    status: 'completed',
    chunkCount: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (input instanceof Request ? input.method : (init?.method ?? 'GET')).toUpperCase();
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}

function renderPicker(onCreated: (id: string) => void, onCancel: () => void) {
  return render(
    <Provider store={buildStore()}>
      <NewConversationPicker workspaceId="w1" onCreated={onCreated} onCancel={onCancel} />
    </Provider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('defaults to whole-workspace scope and creates with no scope key on submit', async () => {
  let createBody: unknown;
  const onCreated = vi.fn();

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

  renderPicker(onCreated, vi.fn());

  fireEvent.click(screen.getByRole('button', { name: 'Start chat' }));

  await waitFor(() => {
    expect(onCreated).toHaveBeenCalledWith('c9');
  });

  expect(createBody).toEqual({ workspaceId: 'w1' });
});

test('switching to "Specific sources" lists only completed documents and active notes, and disables Start chat until one is checked', async () => {
  let createBody: unknown;
  const onCreated = vi.fn();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);

      if (url.includes('/notes') && method === 'GET') {
        expect(url).toContain('status=active');
        return jsonResponse(200, {
          success: true,
          data: { items: [note('n1', 'Refund Policy')], nextCursor: null },
        });
      }
      if (url.includes('/documents') && method === 'GET') {
        expect(url).toContain('status=completed');
        return jsonResponse(200, {
          success: true,
          data: { items: [doc('d1', 'Terms.pdf')], nextCursor: null },
        });
      }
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

  renderPicker(onCreated, vi.fn());

  fireEvent.click(screen.getByRole('radio', { name: 'Specific sources' }));

  await waitFor(() => {
    expect(screen.getByText('Refund Policy')).toBeInTheDocument();
    expect(screen.getByText('Terms.pdf')).toBeInTheDocument();
  });

  expect(screen.getByRole('button', { name: 'Start chat' })).toBeDisabled();

  fireEvent.click(screen.getByRole('checkbox', { name: 'Terms.pdf' }));

  expect(screen.getByRole('button', { name: 'Start chat' })).not.toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Start chat' }));

  await waitFor(() => {
    expect(onCreated).toHaveBeenCalledWith('c9');
  });

  expect(createBody).toEqual({
    workspaceId: 'w1',
    scope: { type: 'selected_sources', sourceIds: ['d1'] },
  });
});

test('Cancel calls onCancel without creating anything', async () => {
  const onCancel = vi.fn();
  const fetchMock = vi.fn(async () => {
    throw new Error('fetch should not be called');
  });
  vi.stubGlobal('fetch', fetchMock);

  renderPicker(vi.fn(), onCancel);

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(onCancel).toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('Cancel is disabled while Start chat is in flight, so it cannot race the create', async () => {
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  let resolvePost!: (response: Response) => void;
  const postResponse = new Promise<Response>((resolve) => {
    resolvePost = resolve;
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      if (url.includes('/conversations') && method === 'POST') {
        return postResponse;
      }
      throw new Error(`unexpected fetch: ${method} ${url}`);
    }),
  );

  renderPicker(onCreated, onCancel);

  fireEvent.click(screen.getByRole('button', { name: 'Start chat' }));

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onCancel).not.toHaveBeenCalled();

  resolvePost(jsonResponse(201, { success: true, data: conv('c9', 'New conversation') }));

  await waitFor(() => {
    expect(onCreated).toHaveBeenCalledWith('c9');
  });
});
