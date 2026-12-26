import { NavLink, useNavigate, useParams } from 'react-router-dom';
import {
  useListConversationsQuery,
  useCreateConversationMutation,
  useDeleteConversationMutation,
  type ConversationDTO,
} from '../../services/conversationsApi';
import { Button } from '../../components/ui/button';

function threadHref(workspaceId: string, conversationId: string): string {
  return `/workspaces/${workspaceId}/chat/${conversationId}`;
}

function ConversationRow({
  conversation,
  workspaceId,
  onDeleted,
}: {
  conversation: ConversationDTO;
  workspaceId: string;
  onDeleted: (deletedId: string) => void;
}) {
  const [deleteConversation, { isLoading: isDeleting }] = useDeleteConversationMutation();

  async function handleDelete() {
    try {
      await deleteConversation(conversation.id).unwrap();
      onDeleted(conversation.id);
    } catch {
      // No inline per-row error surface here — matches the rest of this
      // task's scope; a failed delete just leaves the row in place.
    }
  }

  return (
    <li className="flex items-center justify-between gap-2">
      <NavLink
        to={threadHref(workspaceId, conversation.id)}
        className={({ isActive }) =>
          `block flex-1 rounded-card px-2 py-1 text-sm text-text hover:bg-accent-soft${
            isActive ? ' active bg-accent-soft' : ''
          }`
        }
      >
        {conversation.title}
      </NavLink>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Delete ${conversation.title}`}
        disabled={isDeleting}
        onClick={() => void handleDelete()}
      >
        Delete
      </Button>
    </li>
  );
}

export function ConversationList({ workspaceId }: { workspaceId: string }) {
  const { conversationId } = useParams<{ conversationId: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useListConversationsQuery({ workspaceId });
  const [createConversation, { isLoading: isCreating }] = useCreateConversationMutation();

  async function handleNewChat() {
    try {
      const created = await createConversation({ workspaceId }).unwrap();
      navigate(threadHref(workspaceId, created.id));
    } catch {
      // No inline error surface here — matches the rest of this task's
      // scope; a failed create just leaves the list as-is.
    }
  }

  async function handleDeleted(deletedId: string) {
    await refetch();
    if (deletedId === conversationId) {
      // Absolute, built from the `workspaceId` prop rather than a
      // route-relative `navigate('..')`: ConversationList is rendered by
      // ChatLayout (Task 3), which is itself the element for the parent
      // `chat` route, not for the `:conversationId` child route — a
      // route-relative navigate from here would resolve one level too far
      // up (to the bare workspace page), not to the chat index.
      navigate(`/workspaces/${workspaceId}/chat`);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Button size="sm" disabled={isCreating} onClick={() => void handleNewChat()}>
        {isCreating ? 'Starting…' : 'New chat'}
      </Button>

      {isLoading && <p className="text-text-muted">Loading…</p>}

      {!isLoading && error && (
        <div className="flex items-center gap-2">
          <p className="text-sm text-red-600">Could not load conversations. Try again.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      )}

      {!isLoading && !error && data?.items.length === 0 && (
        <p className="text-text-muted">No conversations yet</p>
      )}

      <ul className="flex flex-col gap-1">
        {data?.items.map((conversation) => (
          <ConversationRow
            key={conversation.id}
            conversation={conversation}
            workspaceId={workspaceId}
            onDeleted={(deletedId) => void handleDeleted(deletedId)}
          />
        ))}
      </ul>
    </div>
  );
}
