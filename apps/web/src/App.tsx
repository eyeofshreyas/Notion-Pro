import { Routes, Route } from 'react-router-dom';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { AppShell } from './components/AppShell';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { WorkspacesPage } from './features/workspaces/WorkspacesPage';
import { useGetMeQuery } from './services/authApi';

function App() {
  // One-shot session bootstrap: the access token only ever lives in memory
  // (ADR 0004), so a fresh page load has none — but the httpOnly refresh
  // cookie may still be good. Firing this before any route renders lets
  // baseQueryWithReauth's existing 401-triggered silent refresh run and
  // repopulate credentials; ProtectedRoute must not get a chance to bounce
  // the user to /login while that's still in flight.
  const { isLoading, isUninitialized } = useGetMeQuery();

  if (isUninitialized || isLoading) {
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
    </Routes>
  );
}

export default App;
