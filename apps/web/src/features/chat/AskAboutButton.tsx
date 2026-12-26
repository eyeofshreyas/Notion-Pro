import { useNavigate } from 'react-router-dom';
import { useCreateConversationMutation } from '../../services/conversationsApi';
import { Button } from '../../components/ui/button';

// Always a fresh single-source-scoped conversation — no picker, no "add to
// existing conversation" option. A note/document row just needs the
// shortest path into a chat about that one source.
export function AskAboutButton({
  workspaceId,
  sourceId,
}: {
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
}) {
  const navigate = useNavigate();
  const [createConversation, { isLoading, error }] = useCreateConversationMutation();

  async function handleClick() {
    try {
      const created = await createConversation({
        workspaceId,
        scope: { type: 'selected_sources', sourceIds: [sourceId] },
      }).unwrap();
      navigate(`/workspaces/${workspaceId}/chat/${created.id}`);
    } catch {
      // `error` below surfaces the failure.
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isLoading}
        onClick={() => void handleClick()}
      >
        {isLoading ? 'Starting…' : '💬 Ask AI about this'}
      </Button>
      {error && <p className="text-xs text-red-600">Could not start a conversation. Try again.</p>}
    </>
  );
}
