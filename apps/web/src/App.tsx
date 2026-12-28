import { Routes, Route, useLocation, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { AppShell } from './components/AppShell';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { WorkspacesPage } from './features/workspaces/WorkspacesPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { NotesLayout } from './features/notes/NotesLayout';
import { NoteEditorPage } from './features/notes/NoteEditorPage';
import { TrashView } from './features/notes/TrashView';
import { DocumentsPage } from './features/documents/DocumentsPage';
import { ChatLayout } from './features/chat/ChatLayout';
import { ChatThreadPage } from './features/chat/ChatThreadPage';
import { useGetMeQuery } from './services/authApi';
import { selectAccessToken } from './store/authSlice';

// DocumentsPage takes `workspaceId` as a prop (so it's independently
// testable, same as NotesSidebar), but as a route element it only has the
// param from the URL — this is the same bridge NotesLayout already is for
// NotesSidebar, just for this one leaf route instead of a whole layout.
function DocumentsRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  if (!workspaceId) return null;
  return <DocumentsPage workspaceId={workspaceId} />;
}

// Same bridge as DocumentsRoute, for the `chat/:conversationId` leaf route.
// The `key` forces a full remount of ChatThreadPage on every conversation
// switch — it guards ChatThreadPage's own local send state (`pending`/
// `error`), which otherwise would carry an in-flight or failed send from the
// previous conversation straight into the new one's view (same class of bug
// NoteEditorPage.tsx's `key={note.id}` already guards against).
function ChatThreadRoute() {
  const { workspaceId, conversationId } = useParams<{
    workspaceId: string;
    conversationId: string;
  }>();
  if (!workspaceId || !conversationId) return null;
  return (
    <ChatThreadPage
      key={conversationId}
      workspaceId={workspaceId}
      conversationId={conversationId}
    />
  );
}

const PUBLIC_PATHS = ['/login', '/register'];

function App() {
  const location = useLocation();
  const accessToken = useSelector(selectAccessToken);
  const isPublicRoute = PUBLIC_PATHS.includes(location.pathname);

  // One-shot session bootstrap: the access token only ever lives in memory
  // (ADR 0004), so a fresh page load has none — but the httpOnly refresh
  // cookie may still be good. Firing this before any protected route renders
  // lets baseQueryWithReauth's existing 401-triggered silent refresh run and
  // repopulate credentials; ProtectedRoute must not get a chance to bounce
  // the user to /login while that's still in flight.
  //
  // Skipped on /login and /register: a visitor deliberately navigating to
  // the login form must not silently rotate and adopt a stale previous
  // user's session just because their (still-valid) refresh cookie is
  // present — that's a real session-adoption hazard on a shared device, not
  // a "stay logged in" convenience. Also skipped once an access token is
  // already in memory (e.g. right after an explicit login) — there's
  // nothing left to bootstrap at that point.
  const skipBootstrap = isPublicRoute || accessToken !== null;
  const { isLoading, isUninitialized } = useGetMeQuery(undefined, { skip: skipBootstrap });

  if (!skipBootstrap && (isUninitialized || isLoading)) {
    return null;
  }

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppShell>
              <DashboardPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/workspaces"
        element={
          <ProtectedRoute>
            <AppShell>
              <WorkspacesPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/workspaces/:workspaceId"
        element={
          <ProtectedRoute>
            <AppShell>
              <NotesLayout />
            </AppShell>
          </ProtectedRoute>
        }
      >
        <Route
          index
          element={<p className="text-text-muted">Select or create a note to get started.</p>}
        />
        <Route path="notes/:noteId" element={<NoteEditorPage />} />
        <Route path="trash" element={<TrashView />} />
        <Route path="documents" element={<DocumentsRoute />} />
        <Route path="chat" element={<ChatLayout />}>
          <Route
            index
            element={
              <p className="text-text-muted">Select or start a conversation to get going.</p>
            }
          />
          <Route path=":conversationId" element={<ChatThreadRoute />} />
        </Route>
      </Route>
    </Routes>
  );
}

export default App;
