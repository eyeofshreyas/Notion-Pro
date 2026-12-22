import { useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { ApiResponse } from '@notion-pro/shared-types';
import {
  notesApi,
  useGetNoteQuery,
  useUpdateNoteMutation,
  useToggleFavoriteMutation,
  useArchiveNoteMutation,
  useTrashNoteMutation,
  type NoteDTO,
} from '../../services/notesApi';
import { useAutosave, type AutosaveStatus } from '../../hooks/useAutosave';
import type { AppDispatch } from '../../store/store';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { NoteEditor } from './NoteEditor';

const CONFLICT_MESSAGE = 'This page changed elsewhere — reload to continue editing';

// A failed `updateNote(...).unwrap()` call throws RTK Query's own error
// shape, not whatever `notesApi.ts`'s `unwrap()` throws internally — that
// helper only ever runs on a successful response, since `fetchBaseQuery`
// never calls `transformResponse` on a non-2xx result. So the 409's
// `NOTE_CONFLICT` code has to be read off `error.data` (the raw, still-parsed
// `ApiResponse` body), not off a `.message` string.
function isNoteConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return false;
  }
  const fetchError = error as FetchBaseQueryError;
  if (fetchError.status !== 409) {
    return false;
  }
  const body = fetchError.data as ApiResponse<never> | undefined;
  return !!body && body.success === false && body.error.code === 'NOTE_CONFLICT';
}

export function NoteEditorPage() {
  const { noteId } = useParams<{ noteId: string }>();
  const { data: note, isLoading, error } = useGetNoteQuery(noteId ?? '', { skip: !noteId });

  if (isLoading) {
    return <p className="text-text-muted">Loading…</p>;
  }

  if (error || !note) {
    return <p className="text-sm text-red-600">Could not load note. Try again.</p>;
  }

  // Keyed by note.id so switching notes remounts this form with fresh local
  // state instead of needing effects to resync title/content/contentVersion
  // whenever the route param changes.
  return <NoteEditorForm key={note.id} note={note} />;
}

// Pokes the two `listNotes` cache entries NotesSidebar subscribes to
// (the active tree and the favorites section) so a favorite/archive/trash
// change made here shows up there without a full page reload. notesApi has
// no cache tags wired up (same constraint WorkspacesPage/NotesSidebar's own
// mutations already work around with an explicit `refetch()`), but this
// component isn't the one holding that query — it's a sibling of
// NotesSidebar under NotesLayout, not a parent/child, so there's no
// `refetch` to call directly. Dispatching the same query's `initiate` thunk
// updates the shared RTK Query cache entry in place; `subscribe: false`
// means this component doesn't itself keep it alive afterwards.
function refreshSidebarLists(dispatch: AppDispatch, workspaceId: string | undefined) {
  if (!workspaceId) return;
  dispatch(
    notesApi.endpoints.listNotes.initiate(
      { workspaceId, status: 'active' },
      { subscribe: false, forceRefetch: true },
    ),
  );
  dispatch(
    notesApi.endpoints.listNotes.initiate(
      { workspaceId, isFavorite: true },
      { subscribe: false, forceRefetch: true },
    ),
  );
}

function NoteEditorForm({ note }: { note: NoteDTO }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();

  const [updateNote] = useUpdateNoteMutation();
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [tags, setTags] = useState(note.tags);
  const [isFavorite, setIsFavorite] = useState(note.isFavorite);

  // Tracked locally rather than through the RTK Query cache: this form
  // already lives and dies with one note (remounted via the `key` above), so
  // a ref carrying the version forward from each save's response is simpler
  // than wiring a cache update for it.
  const contentVersionRef = useRef(note.contentVersion);

  // Title and content are autosaved independently, not bundled into one
  // `updateNote` call. The backend only skips its atomic contentVersion
  // check when `content` is omitted entirely (note.service.ts) — bundling
  // them would make every title-only edit carry `content`/`contentVersion`
  // too, so a title tweak could get a false NOTE_CONFLICT from someone
  // else's unrelated content edit. Splitting them means the title save can
  // never conflict, and only the content save's error can ever be a real
  // conflict.
  const { status: contentStatus, error: contentError } = useAutosave(
    content,
    async (nextContent) => {
      const saved = await updateNote({
        id: note.id,
        content: nextContent,
        contentVersion: contentVersionRef.current,
      }).unwrap();
      contentVersionRef.current = saved.contentVersion;
    },
  );

  const { status: titleStatus, error: titleError } = useAutosave(title, async (nextTitle) => {
    await updateNote({ id: note.id, title: nextTitle }).unwrap();
  });

  // Single combined status line for both saves: "saving" while either is in
  // flight, otherwise an error (content's conflict-vs-generic distinction is
  // preserved below since the title save can never produce a conflict), else
  // "saved" if either just saved.
  const status: AutosaveStatus =
    contentStatus === 'saving' || titleStatus === 'saving'
      ? 'saving'
      : contentStatus === 'error'
        ? 'error'
        : titleStatus === 'error'
          ? 'error'
          : contentStatus === 'saved' || titleStatus === 'saved'
            ? 'saved'
            : 'idle';
  const error = contentStatus === 'error' ? contentError : titleError;

  // Tags are saved immediately on each add/remove, not autosaved/debounced —
  // there's no "typing" to debounce, each click is already a discrete,
  // deliberate change. Its own `updateNote` hook instance keeps its
  // loading/error state independent of the title/content autosave above.
  const [updateTags, { isLoading: isSavingTags, error: tagsError }] = useUpdateNoteMutation();
  async function handleTagsChange(nextTags: string[]) {
    try {
      const saved = await updateTags({ id: note.id, tags: nextTags }).unwrap();
      setTags(saved.tags);
    } catch {
      // `tagsError` below surfaces the failure.
    }
  }

  const [toggleFavorite, { isLoading: isTogglingFavorite, error: favoriteError }] =
    useToggleFavoriteMutation();
  async function handleToggleFavorite() {
    try {
      const saved = await toggleFavorite(note.id).unwrap();
      setIsFavorite(saved.isFavorite);
      refreshSidebarLists(dispatch, workspaceId);
    } catch {
      // `favoriteError` below surfaces the failure.
    }
  }

  // Archiving/trashing navigate back to the workspace root afterward — this
  // page has nothing useful left to show once the note it's editing is no
  // longer active (same reasoning as deleting a workspace row elsewhere:
  // the user needs to land somewhere that still exists).
  const [archiveNote, { isLoading: isArchiving, error: archiveError }] = useArchiveNoteMutation();
  async function handleArchive() {
    try {
      await archiveNote(note.id).unwrap();
      refreshSidebarLists(dispatch, workspaceId);
      if (workspaceId) navigate(`/workspaces/${workspaceId}`);
    } catch {
      // `archiveError` below surfaces the failure.
    }
  }

  const [trashNote, { isLoading: isTrashing, error: trashError }] = useTrashNoteMutation();
  async function handleTrash() {
    try {
      await trashNote(note.id).unwrap();
      refreshSidebarLists(dispatch, workspaceId);
      if (workspaceId) navigate(`/workspaces/${workspaceId}`);
    } catch {
      // `trashError` below surfaces the failure.
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="Note title"
          className="border-none text-2xl font-semibold shadow-none focus-visible:ring-0"
        />
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant={isFavorite ? 'default' : 'outline'}
            size="sm"
            aria-pressed={isFavorite}
            disabled={isTogglingFavorite}
            onClick={() => void handleToggleFavorite()}
          >
            {isFavorite ? '★ Favorited' : '☆ Favorite'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isArchiving}
            onClick={() => void handleArchive()}
          >
            {isArchiving ? 'Archiving…' : 'Archive'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isTrashing}
            onClick={() => void handleTrash()}
          >
            {isTrashing ? 'Moving to trash…' : 'Trash'}
          </Button>
        </div>
      </div>

      {favoriteError && (
        <p className="text-xs text-red-600">Could not update favorite. Try again.</p>
      )}
      {archiveError && <p className="text-xs text-red-600">Could not archive note. Try again.</p>}
      {trashError && (
        <p className="text-xs text-red-600">Could not move note to trash. Try again.</p>
      )}

      <TagEditor
        tags={tags}
        isSaving={isSavingTags}
        error={tagsError}
        onChange={(nextTags) => void handleTagsChange(nextTags)}
      />

      <SaveStatus status={status} error={error} />
      <NoteEditor content={content} onChange={setContent} />
    </div>
  );
}

function TagEditor({
  tags,
  isSaving,
  error,
  onChange,
}: {
  tags: string[];
  isSaving: boolean;
  error: unknown;
  onChange: (nextTags: string[]) => void;
}) {
  const [draft, setDraft] = useState('');

  function handleAdd(event: FormEvent) {
    event.preventDefault();
    const nextTag = draft.trim();
    setDraft('');
    if (!nextTag || tags.includes(nextTag)) return;
    onChange([...tags, nextTag]);
  }

  function handleRemove(tag: string) {
    onChange(tags.filter((existing) => existing !== tag));
  }

  return (
    <div className="flex flex-col gap-2">
      {tags.length === 0 ? (
        <p className="text-xs text-text-muted">No tags yet</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <li
              key={tag}
              className="inline-flex items-center gap-1 rounded-card bg-accent-soft px-2 py-1 text-xs text-text"
            >
              {tag}
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => handleRemove(tag)}
                className="text-text-muted hover:text-text"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={handleAdd} className="flex items-center gap-2">
        <Input
          aria-label="Add tag"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Add a tag"
          className="h-8 w-40 text-sm"
        />
        <Button type="submit" variant="outline" size="sm" disabled={isSaving}>
          {isSaving ? 'Saving…' : 'Add'}
        </Button>
      </form>
      {error ? <p className="text-xs text-red-600">Could not update tags. Try again.</p> : null}
    </div>
  );
}

function SaveStatus({ status, error }: { status: AutosaveStatus; error: unknown }) {
  if (status === 'saving') {
    return <p className="text-xs text-text-muted">Saving…</p>;
  }
  if (status === 'saved') {
    return <p className="text-xs text-text-muted">Saved</p>;
  }
  if (status === 'error') {
    return (
      <p className="text-xs text-red-600">
        {isNoteConflict(error) ? CONFLICT_MESSAGE : 'Could not save changes. Try again.'}
      </p>
    );
  }
  return null;
}
