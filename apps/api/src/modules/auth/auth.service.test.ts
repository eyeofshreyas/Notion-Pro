import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  register,
  login,
  refresh,
  logout,
  EmailTakenError,
  InvalidCredentialsError,
  SessionReuseError,
  InvalidSessionError,
} from './auth.service.js';
import { User } from './user.model.js';
import { Session } from './session.model.js';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  await User.deleteMany({});
  await Session.deleteMany({});
});

test('register creates a user and rejects a duplicate email', async () => {
  await register({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' });
  await expect(
    register({ name: 'Ada2', email: 'ada@example.com', password: 'other-password' }),
  ).rejects.toThrow(EmailTakenError);
});

test('login rejects a wrong password with the same error as a nonexistent email', async () => {
  await register({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' });
  await expect(login({ email: 'ada@example.com', password: 'wrong' }, {})).rejects.toThrow(
    InvalidCredentialsError,
  );
  await expect(login({ email: 'nobody@example.com', password: 'wrong' }, {})).rejects.toThrow(
    InvalidCredentialsError,
  );
});

test('refresh rotates the session and reuse of the old token revokes the whole family', async () => {
  await register({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' });
  const { refreshToken: rt1 } = await login(
    { email: 'ada@example.com', password: 's3cret-password' },
    {},
  );
  const { refreshToken: rt2 } = await refresh(rt1, {});
  // rt1 is now rotated out — using it again must be treated as a replay
  await expect(refresh(rt1, {})).rejects.toThrow(SessionReuseError);
  // and the family (including rt2) must now be dead too
  await expect(refresh(rt2, {})).rejects.toThrow(InvalidSessionError);
});

test('logout revokes the matching session', async () => {
  await register({ name: 'Ada', email: 'ada@example.com', password: 's3cret-password' });
  const { refreshToken } = await login(
    { email: 'ada@example.com', password: 's3cret-password' },
    {},
  );
  await logout(refreshToken);
  // the session is revoked, so trying to refresh with it is a replay, not a
  // silent success
  await expect(refresh(refreshToken, {})).rejects.toThrow(SessionReuseError);
});

test('logout is a no-op when the token matches no session', async () => {
  await expect(logout('not-a-real-token')).resolves.toBeUndefined();
});
