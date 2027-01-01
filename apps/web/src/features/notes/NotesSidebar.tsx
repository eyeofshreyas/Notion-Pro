import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useListNotesQuery, useCreateNoteMutation, type NoteDTO } from '../../services/notesApi';
import { Button } from '../../components/ui/button';
import { ChatIcon, FolderIcon, PageIcon, TrashIcon } from '../../components/icons';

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

// A note's own custom icon when it has one, else the generic page glyph —
// every row needs one or the other, never neither.
function NoteGlyph({ icon }: { icon: string | null }) {
  return icon ? (
    <span aria-hidden="true" className="shrink-0 text-xs leading-none">
      {icon}
    </span>
  ) : (
    <PageIcon className="shrink-0 text-text-muted" />
  );
}

function NoteTreeItem({
  note,
  workspaceId,
  childrenMap,
  onCreateChild,
  isCreatingChild,
  collapsed,
  onToggleCollapsed,
}: {
  note: NoteDTO;
  workspaceId: string;
  childrenMap: Map<string, NoteDTO[]>;
  onCreateChild: (parentId: string) => void;
  isCreatingChild: boolean;
  collapsed: Set<string>;
  onToggleCollapsed: (noteId: string) => void;
}) {
  const children = childrenMap.get(note.id) ?? [];
  const hasChildren = children.length > 0;
  const isCollapsed = collapsed.has(note.id);
  return (
    <li>
      <div className="group flex items-center gap-1">
        <button
          type="button"
          aria-label={isCollapsed ? `Expand ${note.title}` : `Collapse ${note.title}`}
          aria-hidden={!hasChildren}
          tabIndex={hasChildren ? 0 : -1}
          onClick={() => onToggleCollapsed(note.id)}
          className={`flex h-5 w-4 shrink-0 items-center justify-center text-[10px] text-text-muted ${
            hasChildren
              ? 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100'
              : 'invisible'
          }`}
        >
          {isCollapsed ? '▸' : '▾'}
        </button>
        <Link
          to={noteHref(workspaceId, note.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-card px-1 py-1 text-sm text-text hover:bg-accent-soft"
        >
          <NoteGlyph icon={note.icon} />
          <span className="truncate">{note.title}</span>
        </Link>
        <button
          type="button"
          aria-label={`New sub-page under ${note.title}`}
          disabled={isCreatingChild}
          onClick={() => onCreateChild(note.id)}
          className="rounded-card px-2 py-1 text-sm text-text-muted opacity-0 hover:bg-accent-soft hover:text-text focus-visible:opacity-100 disabled:opacity-50 group-hover:opacity-100"
        >
          +
        </button>
      </div>
      {hasChildren && !isCollapsed && (
        <ul className="ml-4 flex flex-col gap-1">
          {children.map((child) => (
            <NoteTreeItem
              key={child.id}
              note={child}
              workspaceId={workspaceId}
              childrenMap={childrenMap}
              onCreateChild={onCreateChild}
              isCreatingChild={isCreatingChild}
              collapsed={collapsed}
              onToggleCollapsed={onToggleCollapsed}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function NotesSidebar({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading, error, refetch } = useListNotesQuery({
    workspaceId,
    status: 'active',
  });
  // `isFavorite: true` already defaults to status "active" server-side
  // (note.service.ts), but the extra client-side filter below means this
  // section can never show a stale/mis-scoped row even if that default ever
  // changes — same defense-in-depth the IDOR-scoped routes elsewhere in this
  // app already favor over trusting a single layer.
  const { data: favoritesData } = useListNotesQuery({ workspaceId, isFavorite: true });
  const [createNote, { isLoading: isCreating, error: createError }] = useCreateNoteMutation();
  const navigate = useNavigate();

  // Every note starts expanded — only collapsing is tracked, so a freshly
  // created sub-page is visible under its parent without needing to also
  // seed this set on create.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  function toggleCollapsed(noteId: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) {
        next.delete(noteId);
      } else {
        next.add(noteId);
      }
      return next;
    });
  }

  const childrenMap = useMemo(() => buildChildrenMap(data?.items ?? []), [data]);
  const roots = useMemo(() => {
    const items = data?.items ?? [];
    const ids = new Set(items.map((note) => note.id));
    // A note whose parentId doesn't resolve to any note in this active-status
    // fetch (parent archived/trashed, no cascade) still needs a way to reach
    // it from the sidebar, so treat it as a root too instead of dropping it.
    return items.filter((note) => note.parentId === null || !ids.has(note.parentId));
  }, [data]);

  // Flat, not nested — a favorited note stays listed here regardless of how
  // deep it sits in the tree above.
  const favorites = useMemo(
    () => (favoritesData?.items ?? []).filter((note) => note.isFavorite),
    [favoritesData],
  );

  // Shared by both the top-level "new page" button and each row's "new
  // sub-page" affordance — only `parentId` differs between the two callers.
  async function createAndNavigate(parentId: string | null) {
    try {
      const created = await createNote({
        workspaceId,
        title: 'Untitled',
        ...(parentId ? { parentId } : {}),
      }).unwrap();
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
      <Button
        type="button"
        size="sm"
        disabled={isCreating}
        onClick={() => void createAndNavigate(null)}
      >
        {isCreating ? 'Creating…' : '+ New page'}
      </Button>

      {createError && <p className="text-sm text-danger">Could not create page. Try again.</p>}

      {favorites.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-display px-2 text-sm italic text-text-muted">Favorites</p>
          <ul className="flex flex-col gap-1">
            {favorites.map((note) => (
              <li key={note.id}>
                <Link
                  to={noteHref(workspaceId, note.id)}
                  className="flex items-center gap-1.5 rounded-card px-2 py-1 text-sm text-text hover:bg-accent-soft"
                >
                  <NoteGlyph icon={note.icon} />
                  <span className="truncate">{note.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {isLoading && <p className="px-2 text-sm text-text-muted">Loading…</p>}

      {!isLoading && error && (
        <p className="px-2 text-sm text-danger">Could not load pages. Try again.</p>
      )}

      {!isLoading && !error && roots.length === 0 && (
        <p className="px-2 text-sm text-text-muted">No pages yet</p>
      )}

      <ul className="flex flex-col gap-1">
        {roots.map((note) => (
          <NoteTreeItem
            key={note.id}
            note={note}
            workspaceId={workspaceId}
            childrenMap={childrenMap}
            onCreateChild={(parentId) => void createAndNavigate(parentId)}
            isCreatingChild={isCreating}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
          />
        ))}
      </ul>

      <div className="mt-auto flex flex-col gap-1">
        <Link
          to={`/workspaces/${workspaceId}/chat`}
          className="flex items-center gap-1.5 rounded-card px-2 py-1 text-sm text-text-muted hover:bg-accent-soft hover:text-text"
        >
          <ChatIcon className="shrink-0" />
          <span>Chat</span>
        </Link>
        <Link
          to={`/workspaces/${workspaceId}/documents`}
          className="flex items-center gap-1.5 rounded-card px-2 py-1 text-sm text-text-muted hover:bg-accent-soft hover:text-text"
        >
          <FolderIcon className="shrink-0" />
          <span>Documents</span>
        </Link>
        <Link
          to={`/workspaces/${workspaceId}/trash`}
          className="flex items-center gap-1.5 rounded-card px-2 py-1 text-sm text-text-muted hover:bg-accent-soft hover:text-text"
        >
          <TrashIcon className="shrink-0" />
          <span>Trash</span>
        </Link>
      </div>
    </nav>
  );
}
