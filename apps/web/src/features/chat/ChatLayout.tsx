import { Outlet, useParams } from 'react-router-dom';
import { ConversationList } from './ConversationList';

// Sidebar-plus-outlet layout for the chat area — mirrors NotesLayout.tsx.
// ProtectedRoute/AppShell wrapping happens once, at the parent
// `/workspaces/:workspaceId` route in App.tsx.
export function ChatLayout() {
  const { workspaceId } = useParams<{ workspaceId: string }>();

  // The parent route is `/workspaces/:workspaceId`, so this is always
  // present when ChatLayout renders; the guard just keeps TypeScript happy
  // without a non-null assertion.
  if (!workspaceId) return null;

  return (
    <div className="flex">
      <ConversationList workspaceId={workspaceId} />
      <div className="flex-1 p-6">
        <Outlet />
      </div>
    </div>
  );
}
