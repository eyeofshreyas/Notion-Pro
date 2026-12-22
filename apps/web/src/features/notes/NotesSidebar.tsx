import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useListNotesQuery, useCreateNoteMutation, type NoteDTO } from '../../services/notesApi';
import { Button } from '../../components/ui/button';

// Absolute paths rather than relative `<Link to={note.id}>`: NotesSidebar is
// rendered once, inside NotesLayout, which is itself the element for the
// `/workspaces/:workspaceId` route — not for the nested `notes/:noteId`
// route. A relative link from here resolves against that parent route, not
// the deeper "notes/" segment, so it has to be spelled out in full to land
// on the right child route regardless of which child is currently showing.
function noteHref(workspaceId: string, noteId: string): string {
  return `/workspaces/${workspaceId}/notes/${noteId}`;
}

function buildChildrenMap(items: NoteDTO[]): Map<string, NoteDTO[]> {
  const map = new Map<string, NoteDTO[]>();
  for (const note of items) {
    if (note.parentId === null) continue;
    const siblings = map.get(note.parentId) ?? [];
    siblings.push(note);
    map.set(note.parentId, siblings);
  }
  return map;
}

function NoteTreeItem({
  note,
  workspaceId,
  childrenMap,
}: {
  note: NoteDTO;
  workspaceId: string;
  childrenMap: Map<string, NoteDTO[]>;
}) {
  const children = childrenMap.get(note.id) ?? [];
  return (
    <li>
      <Link
        to={noteHref(workspaceId, note.id)}
        className="block rounded-card px-2 py-1 text-sm text-text hover:bg-accent-soft"
      >
        {note.title}
      </Link>
      {children.length > 0 && (
        <ul className="ml-4 flex flex-col gap-1">
          {children.map((child) => (
            <NoteTreeItem
              key={child.id}
              note={child}
              workspaceId={workspaceId}
              childrenMap={childrenMap}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function NotesSidebar({ workspaceId }: { workspaceId: string }) {
  const { data, refetch } = useListNotesQuery({ workspaceId, status: 'active' });
  const [createNote, { isLoading: isCreating, error: createError }] = useCreateNoteMutation();
  const navigate = useNavigate();

  const childrenMap = useMemo(() => buildChildrenMap(data?.items ?? []), [data]);
  const roots = useMemo(() => {
    const items = data?.items ?? [];
    const ids = new Set(items.map((note) => note.id));
    // A note whose parentId doesn't resolve to any note in this active-status
    // fetch (parent archived/trashed, no cascade) still needs a way to reach
    // it from the sidebar, so treat it as a root too instead of dropping it.
    return items.filter((note) => note.parentId === null || !ids.has(note.parentId));
  }, [data]);

  async function handleCreate() {
    try {
      const created = await createNote({ workspaceId, title: 'Untitled' }).unwrap();
      // apiClient has no tagTypes wired up for cache invalidation, so pull
      // the list again explicitly, the same way WorkspacesPage does.
      await refetch();
      navigate(noteHref(workspaceId, created.id));
    } catch {
      // `createError` below surfaces the failure.
    }
  }

  return (
    <nav className="flex w-64 shrink-0 flex-col gap-4 border-r border-border bg-surface p-4">
      <Button type="button" size="sm" disabled={isCreating} onClick={() => void handleCreate()}>
        {isCreating ? 'Creating…' : '+ New page'}
      </Button>

      {createError && <p className="text-sm text-red-600">Could not create page. Try again.</p>}

      <ul className="flex flex-col gap-1">
        {roots.map((note) => (
          <NoteTreeItem
            key={note.id}
            note={note}
            workspaceId={workspaceId}
            childrenMap={childrenMap}
          />
        ))}
      </ul>
    </nav>
  );
}
