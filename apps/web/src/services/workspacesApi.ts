import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient } from './apiClient';

export interface WorkspaceDTO {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

interface ListWorkspacesResponse {
  items: WorkspaceDTO[];
  nextCursor: string | null;
}

interface CreateWorkspaceRequest {
  name: string;
  description?: string;
}

interface UpdateWorkspaceRequest {
  id: string;
  name?: string;
  description?: string;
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

export const workspacesApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    listWorkspaces: builder.query<ListWorkspacesResponse, void>({
      query: () => '/workspaces',
      transformResponse: (response: ApiResponse<ListWorkspacesResponse>) => unwrap(response),
    }),
    createWorkspace: builder.mutation<WorkspaceDTO, CreateWorkspaceRequest>({
      query: (body) => ({ url: '/workspaces', method: 'POST', body }),
      transformResponse: (response: ApiResponse<WorkspaceDTO>) => unwrap(response),
    }),
    updateWorkspace: builder.mutation<WorkspaceDTO, UpdateWorkspaceRequest>({
      query: ({ id, ...body }) => ({ url: `/workspaces/${id}`, method: 'PATCH', body }),
      transformResponse: (response: ApiResponse<WorkspaceDTO>) => unwrap(response),
    }),
    deleteWorkspace: builder.mutation<null, string>({
      query: (id) => ({ url: `/workspaces/${id}`, method: 'DELETE' }),
      transformResponse: (response: ApiResponse<null>) => unwrap(response),
    }),
  }),
});

export const {
  useListWorkspacesQuery,
  useCreateWorkspaceMutation,
  useUpdateWorkspaceMutation,
  useDeleteWorkspaceMutation,
} = workspacesApi;
