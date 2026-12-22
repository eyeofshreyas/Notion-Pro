import { Routes, Route, useLocation, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { AppShell } from './components/AppShell';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { WorkspacesPage } from './features/workspaces/WorkspacesPage';
import { NotesLayout } from './features/notes/NotesLayout';
import { useGetMeQuery } from './services/authApi';
import { selectAccessToken } from './store/authSlice';

const PUBLIC_PATHS = ['/login', '/register'];

// Task 5 replaces this with the real editor route element.
function NotePlaceholder() {
  const { noteId } = useParams<{ noteId: string }>();
  return <div>{noteId}</div>;
}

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
              <main>
                <h1>Notion Pro</h1>
              </main>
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
        <Route path="notes/:noteId" element={<NotePlaceholder />} />
      </Route>
    </Routes>
  );
}

export default App;
