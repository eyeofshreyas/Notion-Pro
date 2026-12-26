import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient } from './apiClient';
import type { AppDispatch } from '../store/store';

export interface ConversationDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  title: string;
  scope: { type: 'workspace' | 'selected_sources'; sourceIds: string[] };
  createdAt: string;
  updatedAt: string;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  sources: Array<{
    sourceType: 'note' | 'document';
    sourceId: string;
    chunkId: string;
    title: string;
    pageNumber: number | null;
    excerpt: string;
  }>;
  createdAt: string;
}

interface ListConversationsResponse {
  items: ConversationDTO[];
  nextCursor: string | null;
}

interface ListConversationsRequest {
  workspaceId: string;
}

interface CreateConversationRequest {
  workspaceId: string;
  scope?: { type: 'workspace' } | { type: 'selected_sources'; sourceIds: string[] };
}

interface AskQuestionRequest {
  conversationId: string;
  content: string;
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

// `limit` is always sent at 100 (no cursor UI), same reasoning as
// `notesApi.ts`'s `listNotesQuery` comment.
function listConversationsQuery({ workspaceId }: ListConversationsRequest): string {
  const params = new URLSearchParams({ workspaceId, limit: '100' });
  return `/conversations?${params.toString()}`;
}

export const conversationsApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    listConversations: builder.query<ListConversationsResponse, ListConversationsRequest>({
      query: listConversationsQuery,
      transformResponse: (response: ApiResponse<ListConversationsResponse>) => unwrap(response),
    }),
    createConversation: builder.mutation<ConversationDTO, CreateConversationRequest>({
      query: (body) => ({ url: '/conversations', method: 'POST', body }),
      transformResponse: (response: ApiResponse<ConversationDTO>) => unwrap(response),
    }),
    getConversation: builder.query<
      { conversation: ConversationDTO; messages: MessageDTO[] },
      string
    >({
      query: (id) => `/conversations/${id}`,
      transformResponse: (
        response: ApiResponse<{ conversation: ConversationDTO; messages: MessageDTO[] }>,
      ) => unwrap(response),
    }),
    deleteConversation: builder.mutation<{ deleted: true }, string>({
      query: (id) => ({ url: `/conversations/${id}`, method: 'DELETE' }),
      transformResponse: (response: ApiResponse<{ deleted: true }>) => unwrap(response),
    }),
    askQuestion: builder.mutation<
      { userMessage: MessageDTO; assistantMessage: MessageDTO },
      AskQuestionRequest
    >({
      query: ({ conversationId, content }) => ({
        url: `/conversations/${conversationId}/messages`,
        method: 'POST',
        body: { content },
      }),
      transformResponse: (
        response: ApiResponse<{ userMessage: MessageDTO; assistantMessage: MessageDTO }>,
      ) => unwrap(response),
    }),
  }),
});

export const {
  useListConversationsQuery,
  useCreateConversationMutation,
  useGetConversationQuery,
  useDeleteConversationMutation,
  useAskQuestionMutation,
} = conversationsApi;

// For a create flow that has no `listConversations` query already mounted
// in scope (AskAboutButton, which lives on NoteEditorPage/DocumentsPage, not
// inside ConversationList) — same no-cache-tags situation and fix as
// `notesApi.ts`'s `refreshSidebarLists`: dispatch the list query's own
// `initiate` thunk to refresh the shared cache entry in place, without
// subscribing this component to it.
export function refreshConversationList(dispatch: AppDispatch, workspaceId: string) {
  dispatch(
    conversationsApi.endpoints.listConversations.initiate(
      { workspaceId },
      { subscribe: false, forceRefetch: true },
    ),
  );
}
