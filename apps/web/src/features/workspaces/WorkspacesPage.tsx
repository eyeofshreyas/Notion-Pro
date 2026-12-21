import { useState, type FormEvent } from 'react';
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

export function WorkspacesPage() {
  const { data, isLoading, refetch } = useListWorkspacesQuery();
  const [createWorkspace, { isLoading: isCreating, error: createError }] =
    useCreateWorkspaceMutation();
  const [updateWorkspace, { isLoading: isRenaming }] = useUpdateWorkspaceMutation();
  const [deleteWorkspace] = useDeleteWorkspaceMutation();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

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

  function startRename(workspace: WorkspaceDTO) {
    setEditingId(workspace.id);
    setEditingName(workspace.name);
  }

  async function handleRename(event: FormEvent, id: string) {
    event.preventDefault();
    try {
      await updateWorkspace({ id, name: editingName }).unwrap();
      await refetch();
      setEditingId(null);
    } catch {
      // Leave the row in edit mode so the user can retry or cancel.
    }
  }

  async function handleDelete(id: string) {
    await deleteWorkspace(id).unwrap();
    await refetch();
  }

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <h1 className="mb-6 text-xl font-semibold text-text">Workspaces</h1>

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
            <p className="text-sm text-red-600">Could not create workspace. Try again.</p>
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
            <li
              key={workspace.id}
              className="flex items-center justify-between gap-4 rounded-card border border-border bg-surface p-4"
            >
              {editingId === workspace.id ? (
                <form
                  className="flex flex-1 items-center gap-2"
                  onSubmit={(event) => handleRename(event, workspace.id)}
                >
                  <Input
                    aria-label={`Rename ${workspace.name}`}
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    autoFocus
                  />
                  <Button type="submit" size="sm" disabled={isRenaming}>
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <div>
                    <p className="font-medium text-text">{workspace.name}</p>
                    {workspace.description && (
                      <p className="text-sm text-text-muted">{workspace.description}</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => startRename(workspace)}>
                      Rename
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDelete(workspace.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
