import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  register,
  login,
  refresh,
  logout,
  deleteOwnAccount,
  EmailTakenError,
  InvalidCredentialsError,
  SessionReuseError,
  InvalidSessionError,
} from './auth.service.js';
import { User } from './user.model.js';
import { Session } from './session.model.js';
import { Workspace } from '../workspaces/workspace.model.js';
import type { FileStorage } from '../documents/document.storage.js';

// Throwaway in-memory FileStorage fake — same pattern as
// workspace.service.test.ts's copy; deleteOwnAccount's cascade needs one to
// hand off to forceDeleteWorkspace.
class InMemoryFileStorage implements FileStorage {
  private files = new Map<string, Buffer>();
  private nextId = 0;

  async put(buffer: Buffer): Promise<string> {
    const key = `key-${this.nextId++}`;
    this.files.set(key, buffer);
    return key;
  }

  async get(storageKey: string): Promise<Buffer> {
    const buffer = this.files.get(storageKey);
    if (!buffer) throw new Error('document not found');
    return buffer;
  }

  async delete(storageKey: string): Promise<void> {
    if (!this.files.has(storageKey)) throw new Error('document not found');
    this.files.delete(storageKey);
  }
}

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
  await Workspace.deleteMany({});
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

test('deleteOwnAccount rejects a wrong password without deleting anything', async () => {
  const { user } = await register({ name: 'A', email: 'a@x.com', password: 'right-password' });
  await Workspace.create({ ownerId: user.id, name: 'WS' });

  await expect(deleteOwnAccount(user.id, 'wrong-password', { storage: new InMemoryFileStorage() }))
    .rejects.toThrow(InvalidCredentialsError);

  expect(await User.findById(user.id)).not.toBeNull();
  expect(await Workspace.countDocuments({ ownerId: user.id })).toBe(1);
});

test('deleteOwnAccount deletes every owned workspace, revokes all sessions, and deletes the user', async () => {
  const { user } = await register({ name: 'A', email: 'a@x.com', password: 'right-password' });
  const ws1 = await Workspace.create({ ownerId: user.id, name: 'WS1' });
  const ws2 = await Workspace.create({ ownerId: user.id, name: 'WS2' });
  await Session.create({
    userId: new Types.ObjectId(user.id), familyId: new Types.ObjectId(),
    refreshTokenHash: 'h', revoked: false, expiresAt: new Date(Date.now() + 1000),
  });

  await deleteOwnAccount(user.id, 'right-password', { storage: new InMemoryFileStorage() });

  expect(await User.findById(user.id)).toBeNull();
  expect(await Workspace.countDocuments({ _id: { $in: [ws1._id, ws2._id] } })).toBe(0);
  expect(await Session.countDocuments({ userId: new Types.ObjectId(user.id), revoked: false })).toBe(0);
});

test('deleteOwnAccount never touches another user\'s workspace', async () => {
  const { user: userA } = await register({ name: 'A', email: 'a2@x.com', password: 'right-password' });
  const { user: userB } = await register({ name: 'B', email: 'b@x.com', password: 'whatever-password' });
  const otherWs = await Workspace.create({ ownerId: userB.id, name: 'B workspace' });

  await deleteOwnAccount(userA.id, 'right-password', { storage: new InMemoryFileStorage() });

  expect(await Workspace.findById(otherWs._id)).not.toBeNull();
  expect(await User.findById(userB.id)).not.toBeNull();
});
