import { useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { ApiResponse } from '@notion-pro/shared-types';
import { useGetNoteQuery, useUpdateNoteMutation, type NoteDTO } from '../../services/notesApi';
import { useAutosave, type AutosaveStatus } from '../../hooks/useAutosave';
import { Input } from '../../components/ui/input';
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

function NoteEditorForm({ note }: { note: NoteDTO }) {
  const [updateNote] = useUpdateNoteMutation();
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);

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

  return (
    <div className="flex flex-col gap-4">
      <Input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        aria-label="Note title"
        className="border-none text-2xl font-semibold shadow-none focus-visible:ring-0"
      />
      <SaveStatus status={status} error={error} />
      <NoteEditor content={content} onChange={setContent} />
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
