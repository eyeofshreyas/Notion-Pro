import { useParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import {
  useListNotesQuery,
  useRestoreNoteMutation,
  refreshSidebarLists,
  type NoteDTO,
} from '../../services/notesApi';
import type { AppDispatch } from '../../store/store';
import { Button } from '../../components/ui/button';

// Same per-row extraction WorkspacesPage.tsx uses for its own mutations:
// each row gets its own `restoreNote` hook instance, so isLoading/error is
// naturally scoped to that one row instead of a hand-rolled "which id is
// busy" tracker, and double-clicking one row's Restore can't race a second
// restore call for the same id while the first is still in flight.
function TrashedNoteRow({
  note,
  onRestored,
}: {
  note: NoteDTO;
  onRestored: () => Promise<unknown>;
}) {
  const [restoreNote, { isLoading, error }] = useRestoreNoteMutation();

  async function handleRestore() {
    try {
      await restoreNote(note.id).unwrap();
      await onRestored();
    } catch {
      // `error` below surfaces the failure instead of failing silently.
    }
  }

  return (
    <li className="flex items-center justify-between gap-4 rounded-card border border-border bg-surface p-4">
      <p className="font-medium text-text">{note.title}</p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={isLoading}
          onClick={() => void handleRestore()}
        >
          {isLoading ? 'Restoring…' : 'Restore'}
        </Button>
      </div>
      {error && <p className="text-sm text-danger">Could not restore note. Try again.</p>}
    </li>
  );
}

export function TrashView() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const dispatch = useDispatch<AppDispatch>();
  const { data, isLoading, refetch } = useListNotesQuery(
    { workspaceId: workspaceId ?? '', status: 'trashed' },
    { skip: !workspaceId },
  );

  async function handleRestored() {
    // notesApi has no cache tags wired up, so pull this view's own list
    // again explicitly — the same refetch pattern WorkspacesPage.tsx already
    // established for its own mutations.
    await refetch();
    // NotesSidebar's active-tree and favorites-section queries are separate
    // cache entries this view has no `refetch` handle for (sibling under
    // NotesLayout, not a parent/child) — poke both directly so a restored
    // note reappears in the tree, and in Favorites if it was favorited
    // before being trashed, without a full page reload. Same helper
    // NoteEditorPage uses after its own favorite/archive/trash mutations.
    refreshSidebarLists(dispatch, workspaceId);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl font-semibold text-text">Trash</h1>

      {isLoading && <p className="text-text-muted">Loading…</p>}

      {!isLoading && data?.items.length === 0 && <p className="text-text-muted">Trash is empty.</p>}

      <ul className="flex flex-col gap-3">
        {data?.items.map((note) => (
          <TrashedNoteRow key={note.id} note={note} onRestored={handleRestored} />
        ))}
      </ul>
    </div>
  );
}
