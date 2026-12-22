import { useParams } from 'react-router-dom';
import { useGetNoteQuery } from '../../services/notesApi';
import { Input } from '../../components/ui/input';
import { NoteEditor } from './NoteEditor';

// No save wiring yet (Task 6 adds the debounced autosave hook and makes the
// title input controlled) — this task only has to get a note's content
// on screen through the real editor, in place of Task 4's placeholder.
export function NoteEditorPage() {
  const { noteId } = useParams<{ noteId: string }>();
  const { data: note, isLoading, error } = useGetNoteQuery(noteId ?? '', { skip: !noteId });

  if (isLoading) {
    return <p className="text-text-muted">Loading…</p>;
  }

  if (error || !note) {
    return <p className="text-sm text-red-600">Could not load note. Try again.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <Input
        key={note.id}
        defaultValue={note.title}
        aria-label="Note title"
        className="border-none text-2xl font-semibold shadow-none focus-visible:ring-0"
      />
      <NoteEditor content={note.content} onChange={(json) => console.debug('note changed', json)} />
    </div>
  );
}
