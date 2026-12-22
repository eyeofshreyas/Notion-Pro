import { Outlet, useParams } from 'react-router-dom';
import { NotesSidebar } from './NotesSidebar';

// Purely the sidebar-plus-outlet layout — ProtectedRoute/AppShell wrapping
// happens once, at the parent <Route> in App.tsx, the same way the existing
// /workspaces route wraps WorkspacesPage.
export function NotesLayout() {
  const { workspaceId } = useParams<{ workspaceId: string }>();

  // The parent route is `/workspaces/:workspaceId`, so this is always
  // present when NotesLayout renders; the guard just keeps TypeScript happy
  // without a non-null assertion.
  if (!workspaceId) return null;

  return (
    <div className="flex">
      <NotesSidebar workspaceId={workspaceId} />
      <div className="flex-1 p-6">
        <Outlet />
      </div>
    </div>
  );
}
