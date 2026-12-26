import { useState } from 'react';
import { useCreateConversationMutation } from '../../services/conversationsApi';
import { useListNotesQuery } from '../../services/notesApi';
import { useListDocumentsQuery } from '../../services/documentsApi';
import { Button } from '../../components/ui/button';

type ScopeType = 'workspace' | 'selected_sources';

export function NewConversationPicker({
  workspaceId,
  onCreated,
  onCancel,
}: {
  workspaceId: string;
  onCreated: (conversationId: string) => void;
  onCancel: () => void;
}) {
  const [scopeType, setScopeType] = useState<ScopeType>('workspace');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [createConversation, { isLoading: isCreating, error: createError }] =
    useCreateConversationMutation();

  const skipSources = scopeType !== 'selected_sources';
  const {
    data: notesData,
    isLoading: notesLoading,
    error: notesError,
    refetch: refetchNotes,
  } = useListNotesQuery({ workspaceId, status: 'active' }, { skip: skipSources });
  const {
    data: documentsData,
    isLoading: documentsLoading,
    error: documentsError,
    refetch: refetchDocuments,
  } = useListDocumentsQuery(
    { workspaceId, limit: 100, status: 'completed' },
    { skip: skipSources },
  );

  function toggleSource(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleStartChat() {
    try {
      const created = await createConversation(
        scopeType === 'selected_sources'
          ? { workspaceId, scope: { type: 'selected_sources', sourceIds: [...selectedIds] } }
          : { workspaceId },
      ).unwrap();
      onCreated(created.id);
    } catch {
      // `createError` below surfaces the failure instead of failing silently.
    }
  }

  const disableStart = isCreating || (scopeType === 'selected_sources' && selectedIds.size === 0);

  return (
    <div className="flex flex-col gap-3 rounded-card border border-border p-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-text">Chat scope</legend>
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="radio"
            name="scope"
            checked={scopeType === 'workspace'}
            onChange={() => setScopeType('workspace')}
          />
          Whole workspace
        </label>
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="radio"
            name="scope"
            checked={scopeType === 'selected_sources'}
            onChange={() => setScopeType('selected_sources')}
          />
          Specific sources
        </label>
      </fieldset>

      {scopeType === 'selected_sources' && (
        <>
          {(notesLoading || documentsLoading) && <p className="text-text-muted">Loading…</p>}

          {!notesLoading && notesError && (
            <div className="flex items-center gap-2">
              <p className="text-sm text-red-600">Could not load notes. Try again.</p>
              <Button variant="outline" size="sm" onClick={() => void refetchNotes()}>
                Retry
              </Button>
            </div>
          )}

          {!documentsLoading && documentsError && (
            <div className="flex items-center gap-2">
              <p className="text-sm text-red-600">Could not load documents. Try again.</p>
              <Button variant="outline" size="sm" onClick={() => void refetchDocuments()}>
                Retry
              </Button>
            </div>
          )}

          {!notesLoading &&
            !documentsLoading &&
            !notesError &&
            !documentsError &&
            (notesData?.items.length ?? 0) === 0 &&
            (documentsData?.items.length ?? 0) === 0 && (
              <p className="text-text-muted">No notes or documents available to chat about yet</p>
            )}

          <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
            {notesData?.items.map((note) => (
              <li key={note.id}>
                <label className="flex items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(note.id)}
                    onChange={() => toggleSource(note.id)}
                  />
                  {note.title}
                </label>
              </li>
            ))}
            {documentsData?.items.map((document) => (
              <li key={document.id}>
                <label className="flex items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(document.id)}
                    onChange={() => toggleSource(document.id)}
                  />
                  {document.title}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="flex gap-2">
        <Button size="sm" disabled={disableStart} onClick={() => void handleStartChat()}>
          {isCreating ? 'Starting…' : 'Start chat'}
        </Button>
        <Button variant="outline" size="sm" disabled={isCreating} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {createError && (
        <p className="text-sm text-red-600">Could not start conversation. Try again.</p>
      )}
    </div>
  );
}
