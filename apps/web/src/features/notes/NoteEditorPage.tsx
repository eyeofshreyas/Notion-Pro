import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { ApiResponse } from '@notion-pro/shared-types';
import {
  useGetNoteQuery,
  useListNotesQuery,
  useUpdateNoteMutation,
  useToggleFavoriteMutation,
  useArchiveNoteMutation,
  useTrashNoteMutation,
  refreshSidebarLists,
  type NoteDTO,
} from '../../services/notesApi';
import { useAutosave, type AutosaveStatus } from '../../hooks/useAutosave';
import type { AppDispatch } from '../../store/store';
import { Input } from '../../components/ui/input';
import { Button } from '../../components/ui/button';
import { PageIcon, TagIcon } from '../../components/icons';
import { AskAboutButton } from '../chat/AskAboutButton';
import { NoteEditor } from './NoteEditor';
import { NoteIconPicker } from './NoteIconPicker';

const CONFLICT_MESSAGE = 'This page changed elsewhere — reload to continue editing';

// Builds the chain from (but not including) the current note up to its
// root ancestor, for a Notion-style breadcrumb above the title. A note
// whose parent fell out of the active-status list (archived/trashed, no
// cascade) just truncates the chain early rather than erroring.
function buildAncestors(parentId: string | null, byId: Map<string, NoteDTO>): NoteDTO[] {
  const chain: NoteDTO[] = [];
  const seen = new Set<string>();
  let currentId = parentId;
  while (currentId && !seen.has(currentId)) {
    const current = byId.get(currentId);
    if (!current) break;
    seen.add(currentId);
    chain.unshift(current);
    currentId = current.parentId;
  }
  return chain;
}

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
    return <p className="text-sm text-danger">Could not load note. Try again.</p>;
  }

  // Keyed by note.id so switching notes remounts this form with fresh local
  // state instead of needing effects to resync title/content/contentVersion
  // whenever the route param changes.
  return <NoteEditorForm key={note.id} note={note} />;
}

function NoteEditorForm({ note }: { note: NoteDTO }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();

  const [updateNote] = useUpdateNoteMutation();
  const [title, setTitle] = useState(note.title);
  const [icon, setIcon] = useState(note.icon);
  const [content, setContent] = useState(note.content);
  const [tags, setTags] = useState(note.tags);
  const [isFavorite, setIsFavorite] = useState(note.isFavorite);

  // Icon changes are discrete picks, not continuous typing, so they save
  // immediately like the favorite toggle below rather than going through
  // the title/content autosave debounce.
  const [updateIcon, { isLoading: isSavingIcon, error: iconError }] = useUpdateNoteMutation();
  async function handleIconChange(nextIcon: string | null) {
    try {
      const saved = await updateIcon({ id: note.id, icon: nextIcon }).unwrap();
      setIcon(saved.icon);
      refreshSidebarLists(dispatch, workspaceId);
    } catch {
      // `iconError` below surfaces the failure.
    }
  }

  // Same query NotesSidebar already runs for this workspace — RTK Query
  // dedupes identical args against its existing subscription, so this is a
  // cache read in practice, not a second network round trip. Skipped
  // whenever workspaceId isn't present (e.g. this component rendered
  // outside its normal route) rather than firing with an empty id.
  const { data: activeNotesData } = useListNotesQuery(
    { workspaceId: workspaceId ?? '', status: 'active' },
    { skip: !workspaceId },
  );
  const notesById = useMemo(() => {
    const map = new Map<string, NoteDTO>();
    for (const item of activeNotesData?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [activeNotesData]);
  const ancestors = useMemo(
    () => buildAncestors(note.parentId, notesById),
    [note.parentId, notesById],
  );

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
    // Keep the sidebar's tree/favorites rows in sync with the new title —
    // same refresh every other mutation handler in this file already calls.
    refreshSidebarLists(dispatch, workspaceId);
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

  // AskAboutButton owns its own create-conversation mutation and only
  // reports success/failure back up — `askAboutError` below renders in the
  // same block as favoriteError/archiveError/trashError, matching their
  // layout instead of AskAboutButton rendering its own error inline next to
  // the buttons.
  const [askAboutError, setAskAboutError] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {workspaceId && ancestors.length > 0 && (
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-sm text-text-muted"
        >
          {ancestors.map((ancestor, index) => (
            <span key={ancestor.id} className="flex items-center gap-1.5">
              {index > 0 && <span aria-hidden="true">/</span>}
              <Link
                to={`/workspaces/${workspaceId}/notes/${ancestor.id}`}
                className="flex items-center gap-1 hover:text-text hover:underline"
              >
                {ancestor.icon ? (
                  <span aria-hidden="true">{ancestor.icon}</span>
                ) : (
                  <PageIcon className="shrink-0" />
                )}
                {ancestor.title}
              </Link>
            </span>
          ))}
        </nav>
      )}
      <NoteIconPicker
        icon={icon}
        disabled={isSavingIcon}
        onChange={(nextIcon) => void handleIconChange(nextIcon)}
      />
      {iconError && <p className="text-xs text-danger">Could not update icon. Try again.</p>}
      <div className="flex items-start justify-between gap-4">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          aria-label="Note title"
          className="font-display border-none text-2xl font-semibold shadow-none focus-visible:ring-0"
        />
        <div className="flex shrink-0 gap-2">
          {workspaceId && (
            <AskAboutButton
              workspaceId={workspaceId}
              sourceType="note"
              sourceId={note.id}
              onError={setAskAboutError}
            />
          )}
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

      {askAboutError && (
        <p className="text-xs text-danger">Could not start a conversation. Try again.</p>
      )}
      {favoriteError && (
        <p className="text-xs text-danger">Could not update favorite. Try again.</p>
      )}
      {archiveError && <p className="text-xs text-danger">Could not archive note. Try again.</p>}
      {trashError && (
        <p className="text-xs text-danger">Could not move note to trash. Try again.</p>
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
    <div className="flex items-start gap-3 text-sm">
      <div className="flex h-8 w-20 shrink-0 items-center gap-1.5 text-text-muted">
        <TagIcon className="shrink-0" />
        <span>Tags</span>
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {tags.map((tag) => (
            <span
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
            </span>
          ))}
          <form onSubmit={handleAdd} className="flex items-center gap-2">
            <Input
              aria-label="Add tag"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={tags.length === 0 ? 'No tags yet' : 'Add a tag'}
              className="h-8 w-36 border-none bg-transparent px-1 text-sm shadow-none focus-visible:ring-0"
            />
            {draft && (
              <Button type="submit" variant="outline" size="sm" disabled={isSaving}>
                {isSaving ? 'Saving…' : 'Add'}
              </Button>
            )}
          </form>
        </div>
        {error ? <p className="text-xs text-danger">Could not update tags. Try again.</p> : null}
      </div>
    </div>
  );
}

function SaveStatus({ status, error }: { status: AutosaveStatus; error: unknown }) {
  if (status === 'saving') {
    return (
      <p className="text-xs text-text-muted" aria-live="polite">
        Saving…
      </p>
    );
  }
  if (status === 'saved') {
    return (
      <p className="text-xs text-text-muted" aria-live="polite">
        Saved
      </p>
    );
  }
  if (status === 'error') {
    return (
      <p className="text-xs text-danger" role="alert">
        {isNoteConflict(error) ? CONFLICT_MESSAGE : 'Could not save changes. Try again.'}
      </p>
    );
  }
  return null;
}
