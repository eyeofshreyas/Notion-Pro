import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient } from './apiClient';
import type { AppDispatch } from '../store/store';

export interface NoteDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  content: Record<string, unknown>;
  plainText: string;
  tags: string[];
  isFavorite: boolean;
  status: 'active' | 'archived' | 'trashed';
  contentVersion: number;
  createdAt: string;
  updatedAt: string;
}

interface ListNotesResponse {
  items: NoteDTO[];
  nextCursor: string | null;
}

interface ListNotesRequest {
  workspaceId: string;
  status?: NoteDTO['status'];
  isFavorite?: boolean;
}

interface CreateNoteRequest {
  workspaceId: string;
  title?: string;
  parentId?: string | null;
}

interface UpdateNoteRequest {
  id: string;
  title?: string;
  icon?: string | null;
  content?: Record<string, unknown>;
  contentVersion?: number;
  parentId?: string | null;
  tags?: string[];
}

// The backend's HTTP status always agrees with the envelope's `success`
// flag, so by the time we get here `response.success` is true — this just
// narrows the type to unwrap the envelope for callers.
function unwrap<T>(response: ApiResponse<T>): T {
  if (!response.success) {
    throw new Error(response.error.message);
  }
  return response.data;
}

// No `parentId` filter here by design — the backend's GET /notes doesn't
// accept one either (Task 2 cut it deliberately), so one call fetches the
// whole active tree for a workspace and the sidebar builds the nesting
// client-side.
//
// `limit` is always sent at the server's max (100) rather than left to its
// default of 20: every caller here (the sidebar's active tree, Favorites,
// Trash) already assumes "one call fetches the whole list" and never reads
// `nextCursor`, so silently truncating at 20 would just mean rows going
// missing with no sign anything was cut off. No cursor-pagination UI is
// being added — this just matches the existing assumption instead of
// contradicting it.
function listNotesQuery({ workspaceId, status, isFavorite }: ListNotesRequest): string {
  const params = new URLSearchParams({ workspaceId, limit: '100' });
  if (status) params.set('status', status);
  if (isFavorite !== undefined) params.set('isFavorite', String(isFavorite));
  return `/notes?${params.toString()}`;
}

export const notesApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    listNotes: builder.query<ListNotesResponse, ListNotesRequest>({
      query: listNotesQuery,
      transformResponse: (response: ApiResponse<ListNotesResponse>) => unwrap(response),
    }),
    createNote: builder.mutation<NoteDTO, CreateNoteRequest>({
      query: (body) => ({ url: '/notes', method: 'POST', body }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    getNote: builder.query<NoteDTO, string>({
      query: (id) => `/notes/${id}`,
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    updateNote: builder.mutation<NoteDTO, UpdateNoteRequest>({
      query: ({ id, ...body }) => ({ url: `/notes/${id}`, method: 'PATCH', body }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    trashNote: builder.mutation<NoteDTO, string>({
      query: (id) => ({ url: `/notes/${id}`, method: 'DELETE' }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    restoreNote: builder.mutation<NoteDTO, string>({
      query: (id) => ({ url: `/notes/${id}/restore`, method: 'POST' }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    archiveNote: builder.mutation<NoteDTO, string>({
      query: (id) => ({ url: `/notes/${id}/archive`, method: 'POST' }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
    toggleFavorite: builder.mutation<NoteDTO, string>({
      query: (id) => ({ url: `/notes/${id}/favorite`, method: 'POST' }),
      transformResponse: (response: ApiResponse<NoteDTO>) => unwrap(response),
    }),
  }),
});

export const {
  useListNotesQuery,
  useCreateNoteMutation,
  useGetNoteQuery,
  useUpdateNoteMutation,
  useTrashNoteMutation,
  useRestoreNoteMutation,
  useArchiveNoteMutation,
  useToggleFavoriteMutation,
} = notesApi;

// Pokes the three `listNotes` cache entries the app subscribes to (the
// sidebar's active tree and favorites section, plus TrashView's trashed
// list) so a favorite/archive/trash/restore change made from NoteEditorPage
// or TrashView shows up there without a full page reload. notesApi has no
// cache tags wired up, and the component making the change is a sibling of
// NotesSidebar/TrashView under NotesLayout (not a parent/child), so there's
// no `refetch` to call directly — dispatching the same query's `initiate`
// thunk updates the shared RTK Query cache entry in place. `subscribe: false`
// means the dispatching component doesn't itself keep any entry alive
// afterward. All three entries need refreshing (not just `status: 'active'`)
// because a note's favorite status can affect either active-side list — e.g.
// restoring a note that was favorited before being trashed — and a
// trash/restore from elsewhere in the app must not leave Trash showing stale
// data.
export function refreshSidebarLists(dispatch: AppDispatch, workspaceId: string | undefined) {
  if (!workspaceId) return;
  dispatch(
    notesApi.endpoints.listNotes.initiate(
      { workspaceId, status: 'active' },
      { subscribe: false, forceRefetch: true },
    ),
  );
  dispatch(
    notesApi.endpoints.listNotes.initiate(
      { workspaceId, isFavorite: true },
      { subscribe: false, forceRefetch: true },
    ),
  );
  dispatch(
    notesApi.endpoints.listNotes.initiate(
      { workspaceId, status: 'trashed' },
      { subscribe: false, forceRefetch: true },
    ),
  );
}
