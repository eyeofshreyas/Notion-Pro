import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient } from './apiClient';

export interface DocumentDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  title: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  pageCount?: number;
  chunkCount: number;
  processingError?: string;
  createdAt: string;
  updatedAt: string;
}

interface ListDocumentsResponse {
  items: DocumentDTO[];
  nextCursor: string | null;
}

interface ListDocumentsRequest {
  workspaceId: string;
  status?: DocumentDTO['status'];
  limit: number;
}

interface UploadDocumentRequest {
  workspaceId: string;
  title?: string;
  file: File;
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

// `limit` has no default here (unlike the backend's own 20) — every caller
// is expected to pass it explicitly (always 100, per Global Constraints)
// rather than silently relying on the server default.
function listDocumentsQuery({ workspaceId, status, limit }: ListDocumentsRequest): string {
  const params = new URLSearchParams({ workspaceId, limit: String(limit) });
  if (status) params.set('status', status);
  return `/documents?${params.toString()}`;
}

export const documentsApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    listDocuments: builder.query<ListDocumentsResponse, ListDocumentsRequest>({
      query: listDocumentsQuery,
      transformResponse: (response: ApiResponse<ListDocumentsResponse>) => unwrap(response),
    }),
    // fetchBaseQuery passes a FormData body through to the browser's own
    // fetch untouched — no manual Content-Type, the browser sets the
    // multipart boundary itself, same as apiClient.ts's doc comment says.
    uploadDocument: builder.mutation<DocumentDTO, UploadDocumentRequest>({
      query: ({ workspaceId, title, file }) => {
        const body = new FormData();
        body.append('workspaceId', workspaceId);
        if (title) body.append('title', title);
        body.append('file', file);
        return { url: '/documents', method: 'POST', body };
      },
      transformResponse: (response: ApiResponse<DocumentDTO>) => unwrap(response),
    }),
    // The backend responds 204 No Content (no ApiResponse envelope) — unlike
    // workspacesApi's deleteWorkspace, this must NOT run the result through
    // unwrap(), which would throw on the empty body.
    deleteDocument: builder.mutation<void, string>({
      query: (id) => ({ url: `/documents/${id}`, method: 'DELETE' }),
    }),
    reprocessDocument: builder.mutation<DocumentDTO, string>({
      query: (id) => ({ url: `/documents/${id}/reprocess`, method: 'POST' }),
      transformResponse: (response: ApiResponse<DocumentDTO>) => unwrap(response),
    }),
    // A plain `<a href>` to this route can never authenticate: the Bearer
    // token only ever attaches via prepareHeaders on a JS-initiated
    // fetchBaseQuery call, never on a top-level browser navigation. Routing
    // the download through baseQueryWithReauth (same as every other
    // endpoint here) gets the token attached and the 401-refresh-retry
    // logic for free. The default 'json' responseHandler would try to
    // JSON.parse a binary file and throw, so this overrides it to read the
    // body as a Blob instead — the caller turns that into a client-side
    // save (DocumentsPage.tsx).
    downloadDocument: builder.query<Blob, string>({
      query: (id) => ({
        url: `/documents/${id}/download`,
        responseHandler: (response: Response) => response.blob(),
      }),
    }),
  }),
});

export const {
  useListDocumentsQuery,
  useUploadDocumentMutation,
  useDeleteDocumentMutation,
  useReprocessDocumentMutation,
  useLazyDownloadDocumentQuery,
} = documentsApi;
