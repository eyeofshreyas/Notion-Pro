import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../store/authSlice';
import { useLogoutMutation } from '../services/authApi';
import { Button } from './ui/button';

// Basic authenticated-area chrome: who's logged in, a way to get to
// /workspaces, and a way to log out. A workspace *switcher* is Phase 3+
// per the plan — this is just enough navigation not to be a dead end.
export function AppShell({ children }: { children: ReactNode }) {
  const user = useSelector(selectCurrentUser);
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();

  return (
    <div className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3">
        <nav className="flex items-center gap-4">
          <Link to="/" className="font-display text-lg italic text-text">
            Notion Pro
          </Link>
          <Link to="/workspaces" className="text-sm text-text-muted hover:text-text">
            Workspaces
          </Link>
        </nav>
        <div className="flex items-center gap-3">
          {user && <span className="text-sm text-text-muted">{user.name}</span>}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoggingOut}
            onClick={() => void logout()}
          >
            {isLoggingOut ? 'Logging out…' : 'Log out'}
          </Button>
        </div>
      </header>
      {children}
    </div>
  );
}
