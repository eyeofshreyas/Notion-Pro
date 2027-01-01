import { useEffect, useState, type FormEvent } from 'react';
import {
  useListDocumentsQuery,
  useUploadDocumentMutation,
  useDeleteDocumentMutation,
  useReprocessDocumentMutation,
  useLazyDownloadDocumentQuery,
  type DocumentDTO,
} from '../../services/documentsApi';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { AskAboutButton } from '../chat/AskAboutButton';

// Saves a blob fetched via RTK Query client-side, under the document's real
// filename, without ever navigating the browser away from the page (which
// is what a plain `<a href>` to the download route would otherwise do, and
// which can't carry the in-memory Bearer token anyway).
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately after dispatching the click can abort the download
  // in some browsers — defer it to the next tick instead.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function hasInFlightDocument(items: DocumentDTO[]): boolean {
  return items.some((doc) => doc.status === 'queued' || doc.status === 'processing');
}

function statusText(doc: DocumentDTO): string {
  return doc.status === 'processing' ? 'processing...' : doc.status;
}

// Each row gets its own delete/reprocess mutation hook instances — same
// per-row pattern WorkspacesPage.tsx/TrashView.tsx already use — so
// isLoading/error is naturally scoped to that one row instead of a
// hand-rolled "which id is busy" tracker.
function DocumentRow({
  doc,
  workspaceId,
  onChanged,
}: {
  doc: DocumentDTO;
  workspaceId: string;
  onChanged: () => Promise<unknown>;
}) {
  const [deleteDocument, { isLoading: isDeleting, error: deleteError }] =
    useDeleteDocumentMutation();
  const [reprocessDocument, { isLoading: isReprocessing, error: reprocessError }] =
    useReprocessDocumentMutation();
  const [triggerDownload, { isFetching: isDownloading }] = useLazyDownloadDocumentQuery();
  const [downloadFailed, setDownloadFailed] = useState(false);
  // AskAboutButton owns its own create-conversation mutation and only
  // reports success/failure back up — `askAboutFailed` below renders in the
  // same block as downloadFailed/deleteError/reprocessError, matching their
  // layout instead of AskAboutButton rendering its own error inline next to
  // the buttons.
  const [askAboutFailed, setAskAboutFailed] = useState(false);

  async function handleDownload() {
    setDownloadFailed(false);
    try {
      const blob = await triggerDownload(doc.id).unwrap();
      saveBlob(blob, doc.originalFileName);
    } catch {
      setDownloadFailed(true);
    }
  }

  async function handleDelete() {
    try {
      await deleteDocument(doc.id).unwrap();
      await onChanged();
    } catch {
      // `deleteError` below surfaces the failure instead of failing silently.
    }
  }

  async function handleReprocess() {
    try {
      await reprocessDocument(doc.id).unwrap();
      await onChanged();
    } catch {
      // `reprocessError` below surfaces the failure.
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-card border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium text-text">{doc.title}</p>
          <p className="text-sm text-text-muted" aria-live="polite">
            {statusText(doc)}
          </p>
          {doc.status === 'failed' && doc.processingError && (
            <p className="text-sm text-danger" role="alert">
              {doc.processingError}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <AskAboutButton
            workspaceId={workspaceId}
            sourceType="document"
            sourceId={doc.id}
            onError={setAskAboutFailed}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={isDownloading}
            onClick={() => void handleDownload()}
          >
            {isDownloading ? 'Downloading…' : 'Download'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={isReprocessing}
            onClick={() => void handleReprocess()}
          >
            {isReprocessing ? 'Reprocessing…' : 'Reprocess'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={isDeleting}
            onClick={() => void handleDelete()}
          >
            {isDeleting ? 'Deleting…' : 'Delete'}
          </Button>
        </div>
      </div>
      {askAboutFailed && (
        <p className="text-sm text-danger">Could not start a conversation. Try again.</p>
      )}
      {downloadFailed && (
        <p className="text-sm text-danger">Could not download document. Try again.</p>
      )}
      {deleteError && <p className="text-sm text-danger">Could not delete document. Try again.</p>}
      {reprocessError && (
        <p className="text-sm text-danger">Could not reprocess document. Try again.</p>
      )}
    </li>
  );
}

export function DocumentsPage({ workspaceId }: { workspaceId: string }) {
  const [pollingInterval, setPollingInterval] = useState(0);
  const { data, isLoading, error, refetch } = useListDocumentsQuery(
    { workspaceId, limit: 100 },
    { pollingInterval },
  );
  const [uploadDocument, { isLoading: isUploading, error: uploadError }] =
    useUploadDocumentMutation();

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');

  // Polls while any document is still queued/processing so a status change
  // (e.g. queued -> completed) shows up without a manual refresh, and stops
  // once nothing is in flight. This is one render behind `data`, which is
  // fine for a 3s poll — the decision just has to use the *previous*
  // response, since the hook's own options can't depend on its own result.
  useEffect(() => {
    setPollingInterval(hasInFlightDocument(data?.items ?? []) ? 3000 : 0);
  }, [data]);

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    try {
      await uploadDocument({ workspaceId, title: title || undefined, file }).unwrap();
      // documentsApi has no cache tags wired up, so pull the list again
      // explicitly — same pattern WorkspacesPage.tsx uses after create.
      await refetch();
      setFile(null);
      setTitle('');
    } catch {
      // `uploadError` below surfaces the failure.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold text-text">Documents</h1>

      <form
        onSubmit={(event) => void handleUpload(event)}
        className="flex flex-col gap-4 rounded-card border border-border bg-surface p-6 shadow-sm"
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="document-title">Title</Label>
          <Input
            id="document-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="document-file">File</Label>
          <Input
            id="document-file"
            type="file"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>

        {uploadError && (
          <p className="text-sm text-danger">Could not upload document. Try again.</p>
        )}

        <Button type="submit" disabled={isUploading || !file}>
          {isUploading ? 'Uploading…' : 'Upload'}
        </Button>
      </form>

      {isLoading && <p className="text-text-muted">Loading…</p>}

      {!isLoading && error && (
        <div className="flex items-center gap-2">
          <p className="text-sm text-danger">Could not load documents. Try again.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      )}

      {!isLoading && !error && data?.items.length === 0 && (
        <p className="text-text-muted">No documents yet</p>
      )}

      <ul className="flex flex-col gap-3">
        {data?.items.map((doc) => (
          <DocumentRow key={doc.id} doc={doc} workspaceId={workspaceId} onChanged={refetch} />
        ))}
      </ul>
    </div>
  );
}
