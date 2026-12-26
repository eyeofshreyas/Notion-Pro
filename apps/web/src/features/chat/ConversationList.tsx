import { useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import {
  useListConversationsQuery,
  useDeleteConversationMutation,
  type ConversationDTO,
} from '../../services/conversationsApi';
import { Button } from '../../components/ui/button';
import { NewConversationPicker } from './NewConversationPicker';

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
  const [deleteConversation, { isLoading: isDeleting, error: deleteError }] =
    useDeleteConversationMutation();

  async function handleDelete() {
    try {
      await deleteConversation(conversation.id).unwrap();
      onDeleted(conversation.id);
    } catch {
      // `deleteError` below surfaces the failure instead of failing silently.
    }
  }

  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <NavLink
          to={threadHref(workspaceId, conversation.id)}
          className={({ isActive }) =>
            `block flex-1 truncate rounded-card px-2 py-1 text-sm text-text hover:bg-accent-soft${
              isActive ? ' bg-accent-soft' : ''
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
      </div>
      {deleteError && (
        <p className="text-xs text-red-600">Could not delete conversation. Try again.</p>
      )}
    </li>
  );
}

export function ConversationList({ workspaceId }: { workspaceId: string }) {
  const { conversationId } = useParams<{ conversationId: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useListConversationsQuery({ workspaceId });
  const [isPickerOpen, setIsPickerOpen] = useState(false);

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

  // `refetch` comes from this component's own `useListConversationsQuery`
  // call above — conversationsApi has no cache tags wired up, so without
  // this the sidebar keeps showing its pre-create snapshot after a new
  // conversation is created from here (it stays mounted across the
  // `chat` -> `chat/:conversationId` navigation).
  async function handleCreated(id: string) {
    setIsPickerOpen(false);
    await refetch();
    navigate(threadHref(workspaceId, id));
  }

  if (isPickerOpen) {
    return (
      <NewConversationPicker
        workspaceId={workspaceId}
        onCreated={(id) => void handleCreated(id)}
        onCancel={() => setIsPickerOpen(false)}
      />
    );
  }

  return (
    <div className="flex w-64 shrink-0 flex-col gap-4 border-r border-border bg-surface p-4">
      <Button size="sm" onClick={() => setIsPickerOpen(true)}>
        New chat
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
