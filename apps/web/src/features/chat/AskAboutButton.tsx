import { useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import {
  useCreateConversationMutation,
  refreshConversationList,
} from '../../services/conversationsApi';
import type { AppDispatch } from '../../store/store';
import { Button } from '../../components/ui/button';
import { ChatIcon } from '../../components/icons';

// Always a fresh single-source-scoped conversation — no picker, no "add to
// existing conversation" option. A note/document row just needs the
// shortest path into a chat about that one source.
//
// Renders only the button itself, not an error line — both host files
// (NoteEditorPage.tsx, DocumentsPage.tsx) already render their own
// mutation errors as a block-level sibling below their button row, not
// inside it. An error `<p>` rendered from inside this component would sit
// as a flex item in that row instead, squeezed next to the other buttons.
// `onError` lets each host fold this failure into its own existing error
// block, in the same place and the same text-danger convention its other
// errors already use.
export function AskAboutButton({
  workspaceId,
  sourceId,
  onError,
}: {
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  onError: (hasError: boolean) => void;
}) {
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();
  const [createConversation, { isLoading }] = useCreateConversationMutation();

  async function handleClick() {
    onError(false);
    try {
      const created = await createConversation({
        workspaceId,
        scope: { type: 'selected_sources', sourceIds: [sourceId] },
      }).unwrap();
      // No `listConversations` query is mounted here (this button lives on
      // NoteEditorPage/DocumentsPage, not inside ConversationList), so pull
      // the sidebar's list again explicitly before navigating there.
      refreshConversationList(dispatch, workspaceId);
      navigate(`/workspaces/${workspaceId}/chat/${created.id}`);
    } catch {
      onError(true);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={isLoading}
      onClick={() => void handleClick()}
      className="gap-1.5"
    >
      {isLoading ? (
        'Starting…'
      ) : (
        <>
          <ChatIcon className="shrink-0" />
          Ask AI about this
        </>
      )}
    </Button>
  );
}
