import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useListWorkspacesQuery, type WorkspaceDTO } from '../../services/workspacesApi';
import { useListNotesQuery, useCreateNoteMutation, type NoteDTO } from '../../services/notesApi';
import { useListDocumentsQuery, type DocumentDTO } from '../../services/documentsApi';
import { useListConversationsQuery, type ConversationDTO } from '../../services/conversationsApi';
import { Button } from '../../components/ui/button';
import { ChatIcon, FolderIcon, PageIcon, StarIcon } from '../../components/icons';

const MAX_ROWS = 5;

function pickDefaultWorkspaceId(items: WorkspaceDTO[]): string | null {
  if (items.length === 0) return null;
  return items.reduce((latest, item) => (item.updatedAt > latest.updatedAt ? item : latest)).id;
}

function noteEditorHref(workspaceId: string, noteId: string): string {
  return `/workspaces/${workspaceId}/notes/${noteId}`;
}

function chatThreadHref(workspaceId: string, conversationId: string): string {
  return `/workspaces/${workspaceId}/chat/${conversationId}`;
}

function documentStatusText(doc: DocumentDTO): string {
  return doc.status === 'processing' ? 'processing...' : doc.status;
}

function Section({
  icon,
  title,
  isLoading,
  error,
  onRetry,
  isEmpty,
  emptyMessage,
  children,
}: {
  icon: ReactNode;
  title: string;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  isEmpty: boolean;
  emptyMessage: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-card border border-border bg-surface p-4">
      <h2 className="flex items-center gap-1.5 font-medium text-text">
        {icon}
        <span>{title}</span>
      </h2>
      {isLoading && <p className="text-text-muted">Loading…</p>}
      {!isLoading && !!error && (
        <div className="flex items-center gap-2">
          <p className="text-sm text-danger" role="alert">
            Could not load. Try again.
          </p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
      {!isLoading && !error && isEmpty && <p className="text-text-muted">{emptyMessage}</p>}
      {!isLoading && !error && !isEmpty && children}
    </section>
  );
}

export function DashboardPage() {
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const navigate = useNavigate();

  const {
    data: workspacesData,
    isLoading: workspacesLoading,
    error: workspacesError,
    refetch: refetchWorkspaces,
  } = useListWorkspacesQuery();

  const workspaces = workspacesData?.items ?? [];
  // Derived at render time, not stored via effect: once the user picks a
  // workspace explicitly, `activeWorkspaceId` takes over and a later
  // refetch of this same query can't silently yank them back to a
  // different one. Before that pick (or before workspaces has loaded at
  // all), this falls back to the most-recently-updated workspace.
  const effectiveWorkspaceId = activeWorkspaceId ?? pickDefaultWorkspaceId(workspaces);

  const skip = !effectiveWorkspaceId;
  const workspaceId = effectiveWorkspaceId ?? '';

  const {
    data: recentNotesData,
    isLoading: recentNotesLoading,
    error: recentNotesError,
    refetch: refetchRecentNotes,
  } = useListNotesQuery({ workspaceId, status: 'active' }, { skip });
  const {
    data: favoritesData,
    isLoading: favoritesLoading,
    error: favoritesError,
    refetch: refetchFavorites,
  } = useListNotesQuery({ workspaceId, isFavorite: true }, { skip });
  const {
    data: documentsData,
    isLoading: documentsLoading,
    error: documentsError,
    refetch: refetchDocuments,
  } = useListDocumentsQuery({ workspaceId, limit: 100 }, { skip });
  const {
    data: conversationsData,
    isLoading: conversationsLoading,
    error: conversationsError,
    refetch: refetchConversations,
  } = useListConversationsQuery({ workspaceId }, { skip });

  const [createNote, { isLoading: isCreatingNote, error: createNoteError }] =
    useCreateNoteMutation();

  async function handleCreateNote() {
    if (!effectiveWorkspaceId) return;
    try {
      const created = await createNote({
        workspaceId: effectiveWorkspaceId,
        title: 'Untitled',
      }).unwrap();
      navigate(noteEditorHref(effectiveWorkspaceId, created.id));
    } catch {
      // `createNoteError` below surfaces the failure instead of failing silently.
    }
  }

  if (workspacesError) {
    return (
      <main className="min-h-screen bg-background px-4 py-10">
        <div className="mx-auto w-full max-w-2xl">
          <h1 className="mb-6 font-display text-2xl font-semibold text-text">Dashboard</h1>
          <div className="flex items-center gap-2">
            <p className="text-sm text-danger" role="alert">
              Could not load your workspaces. Try again.
            </p>
            <Button variant="outline" size="sm" onClick={() => void refetchWorkspaces()}>
              Retry
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (!workspacesLoading && workspaces.length === 0) {
    return (
      <main className="min-h-screen bg-background px-4 py-10">
        <div className="mx-auto w-full max-w-2xl">
          <h1 className="mb-6 font-display text-2xl font-semibold text-text">Dashboard</h1>
          <p className="text-text-muted">
            No workspaces yet —{' '}
            <Link to="/workspaces" className="text-accent underline">
              create one
            </Link>{' '}
            to get started.
          </p>
        </div>
      </main>
    );
  }

  const recentNotes: NoteDTO[] = (recentNotesData?.items ?? []).slice(0, MAX_ROWS);
  const favorites: NoteDTO[] = (favoritesData?.items ?? [])
    .filter((n) => n.isFavorite)
    .slice(0, MAX_ROWS);
  const documents: DocumentDTO[] = (documentsData?.items ?? []).slice(0, MAX_ROWS);
  const conversations: ConversationDTO[] = (conversationsData?.items ?? []).slice(0, MAX_ROWS);

  return (
    <main className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <h1 className="font-display text-2xl font-semibold text-text">Dashboard</h1>

        <div className="flex items-center gap-3">
          <select
            aria-label="Active workspace"
            value={effectiveWorkspaceId ?? ''}
            onChange={(event) => setActiveWorkspaceId(event.target.value)}
            className="flex h-10 rounded-card border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={!effectiveWorkspaceId || isCreatingNote}
            onClick={() => void handleCreateNote()}
          >
            + New note
          </Button>
          {effectiveWorkspaceId && (
            <Button asChild variant="outline" size="sm">
              <Link to={`/workspaces/${effectiveWorkspaceId}/documents`}>Upload</Link>
            </Button>
          )}
          {createNoteError && (
            <p className="text-sm text-danger" role="alert">
              Could not create note. Try again.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Section
            icon={<PageIcon className="shrink-0 text-text-muted" />}
            title="Recent notes"
            isLoading={workspacesLoading || recentNotesLoading}
            error={recentNotesError}
            onRetry={() => void refetchRecentNotes()}
            isEmpty={recentNotes.length === 0}
            emptyMessage="Nothing here yet"
          >
            <ul className="flex flex-col gap-1">
              {recentNotes.map((n) => (
                <li key={n.id}>
                  <Link
                    to={noteEditorHref(effectiveWorkspaceId ?? '', n.id)}
                    className="text-sm text-text hover:underline"
                  >
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            icon={<StarIcon className="shrink-0 text-text-muted" />}
            title="Favorites"
            isLoading={workspacesLoading || favoritesLoading}
            error={favoritesError}
            onRetry={() => void refetchFavorites()}
            isEmpty={favorites.length === 0}
            emptyMessage="Nothing here yet"
          >
            <ul className="flex flex-col gap-1">
              {favorites.map((n) => (
                <li key={n.id}>
                  <Link
                    to={noteEditorHref(effectiveWorkspaceId ?? '', n.id)}
                    className="text-sm text-text hover:underline"
                  >
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            icon={<FolderIcon className="shrink-0 text-text-muted" />}
            title="Recent documents"
            isLoading={workspacesLoading || documentsLoading}
            error={documentsError}
            onRetry={() => void refetchDocuments()}
            isEmpty={documents.length === 0}
            emptyMessage="Nothing here yet"
          >
            <ul className="flex flex-col gap-1">
              {documents.map((d) => (
                <li key={d.id} className="text-sm text-text">
                  <Link
                    to={`/workspaces/${effectiveWorkspaceId}/documents`}
                    className="hover:underline"
                  >
                    {d.title}
                  </Link>{' '}
                  <span className="text-text-muted">{documentStatusText(d)}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            icon={<ChatIcon className="shrink-0 text-text-muted" />}
            title="Recent conversations"
            isLoading={workspacesLoading || conversationsLoading}
            error={conversationsError}
            onRetry={() => void refetchConversations()}
            isEmpty={conversations.length === 0}
            emptyMessage="Nothing here yet"
          >
            <ul className="flex flex-col gap-1">
              {conversations.map((c) => (
                <li key={c.id}>
                  <Link
                    to={chatThreadHref(effectiveWorkspaceId ?? '', c.id)}
                    className="text-sm text-text hover:underline"
                  >
                    {c.title}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </main>
  );
}
