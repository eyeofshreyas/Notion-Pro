import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRegisterMutation, useLoginMutation } from '../../services/authApi';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signInError, setSignInError] = useState<string | null>(null);
  const [register, { isLoading: isRegistering, error }] = useRegisterMutation();
  const [login, { isLoading: isLoggingIn }] = useLoginMutation();
  const navigate = useNavigate();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSignInError(null);

    try {
      await register({ name, email, password }).unwrap();
    } catch {
      // `error` from the register mutation already carries the failure for the UI below.
      return;
    }

    // Registration alone doesn't establish a session (no setCredentials
    // dispatch in authApi) — log in with the same credentials right after
    // so the "/" redirect below actually lands past ProtectedRoute instead
    // of bouncing straight back to /login. The account now exists even if
    // this call fails, so that failure needs its own message rather than
    // silently leaving the user on this page with no feedback.
    try {
      await login({ email, password }).unwrap();
      navigate('/');
    } catch {
      setSignInError('Account created, but automatic sign-in failed — please log in.');
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-card border border-border bg-surface p-6"
      >
        <h1 className="mb-6 font-display text-2xl font-semibold text-text">Create an account</h1>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </div>

        {error && (
          <p className="mb-4 text-sm text-danger" role="alert">
            Could not create your account. Try again.
          </p>
        )}

        {signInError && (
          <p className="mb-4 text-sm text-danger" role="alert">
            {signInError}
          </p>
        )}

        <Button type="submit" className="w-full" disabled={isRegistering || isLoggingIn}>
          {isRegistering || isLoggingIn ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </main>
  );
}
