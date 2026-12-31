import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { ApiResponse } from '@notion-pro/shared-types';
import {
  useListWorkspacesQuery,
  useCreateWorkspaceMutation,
  useUpdateWorkspaceMutation,
  useDeleteWorkspaceMutation,
  type WorkspaceDTO,
} from '../../services/workspacesApi';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

const NOT_EMPTY_MESSAGE = 'This workspace still has pages in it. Move or trash them first.';

// Same reasoning as NoteEditorPage.tsx's `isNoteConflict`: fetchBaseQuery
// never runs workspacesApi.ts's `unwrap()` on a non-2xx response, so the
// 409's `WORKSPACE_NOT_EMPTY` code has to be read off the raw `error.data`
// envelope instead.
function isWorkspaceNotEmpty(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return false;
  }
  const fetchError = error as FetchBaseQueryError;
  if (fetchError.status !== 409) {
    return false;
  }
  const body = fetchError.data as ApiResponse<never> | undefined;
  return !!body && body.success === false && body.error.code === 'WORKSPACE_NOT_EMPTY';
}

// Each row gets its own update/delete mutation hook instances (instead of
// one shared pair up in WorkspacesPage) so RTK Query's own isLoading/error
// state is naturally per-row — no hand-rolled "which id is busy" tracking,
// and a double-click on one row's Delete can't race a second DELETE for the
// same id while the first is still in flight.
function WorkspaceRow({
  workspace,
  onChanged,
}: {
  workspace: WorkspaceDTO;
  onChanged: () => Promise<unknown>;
}) {
  const [updateWorkspace, { isLoading: isRenaming, error: renameError }] =
    useUpdateWorkspaceMutation();
  const [deleteWorkspace, { isLoading: isDeleting, error: deleteError }] =
    useDeleteWorkspaceMutation();

  const [isEditing, setIsEditing] = useState(false);
  const [editingName, setEditingName] = useState(workspace.name);

  function startRename() {
    setEditingName(workspace.name);
    setIsEditing(true);
  }

  async function handleRename(event: FormEvent) {
    event.preventDefault();
    try {
      await updateWorkspace({ id: workspace.id, name: editingName }).unwrap();
      await onChanged();
      setIsEditing(false);
    } catch {
      // Leave the row in edit mode so the user can retry or cancel;
      // `renameError` below surfaces the failure.
    }
  }

  async function handleDelete() {
    try {
      await deleteWorkspace(workspace.id).unwrap();
      await onChanged();
    } catch {
      // `deleteError` below surfaces the failure instead of failing silently.
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-card border border-border bg-surface p-4">
      {isEditing ? (
        <form className="flex items-center gap-2" onSubmit={handleRename}>
          <Input
            aria-label={`Rename ${workspace.name}`}
            value={editingName}
            onChange={(event) => setEditingName(event.target.value)}
            autoFocus
          />
          <Button type="submit" size="sm" disabled={isRenaming}>
            {isRenaming ? 'Saving…' : 'Save'}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setIsEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-medium text-text">{workspace.name}</p>
            {workspace.description && (
              <p className="text-sm text-text-muted">{workspace.description}</p>
            )}
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/workspaces/${workspace.id}`}>Open</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to={`/workspaces/${workspace.id}/documents`}>Documents</Link>
            </Button>
            <Button variant="outline" size="sm" onClick={startRename}>
              Rename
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
      )}

      {renameError && (
        <p className="text-sm text-danger" role="alert">
          Could not rename workspace. Try again.
        </p>
      )}
      {deleteError && (
        <p className="text-sm text-danger" role="alert">
          {isWorkspaceNotEmpty(deleteError)
            ? NOT_EMPTY_MESSAGE
            : 'Could not delete workspace. Try again.'}
        </p>
      )}
    </li>
  );
}

export function WorkspacesPage() {
  const { data, isLoading, refetch } = useListWorkspacesQuery();
  const [createWorkspace, { isLoading: isCreating, error: createError }] =
    useCreateWorkspaceMutation();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    try {
      await createWorkspace({ name, description: description || undefined }).unwrap();
      // apiClient has no tagTypes wired up for cache invalidation, so pull
      // the list again explicitly — the row has to come from the server's
      // response, not just get assembled locally from form state.
      await refetch();
      setName('');
      setDescription('');
    } catch {
      // `createError` below already carries the failure for the UI.
    }
  }

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="mb-6 font-display text-2xl font-semibold text-text">Workspaces</h1>

        <form
          onSubmit={handleCreate}
          className="mb-8 flex flex-col gap-4 rounded-card border border-border bg-surface p-6 shadow-sm"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="workspace-name">Name</Label>
            <Input
              id="workspace-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="workspace-description">Description</Label>
            <Input
              id="workspace-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          {createError && (
            <p className="text-sm text-danger" role="alert">
              Could not create workspace. Try again.
            </p>
          )}

          <Button type="submit" disabled={isCreating}>
            {isCreating ? 'Creating…' : 'Create workspace'}
          </Button>
        </form>

        {isLoading && <p className="text-text-muted">Loading…</p>}

        {!isLoading && data?.items.length === 0 && (
          <p className="text-text-muted">No workspaces yet — create one above.</p>
        )}

        <ul className="flex flex-col gap-3">
          {data?.items.map((workspace) => (
            <WorkspaceRow key={workspace.id} workspace={workspace} onChanged={refetch} />
          ))}
        </ul>
      </div>
    </main>
  );
}
