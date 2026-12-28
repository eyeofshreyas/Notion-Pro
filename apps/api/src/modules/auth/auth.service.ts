import { Types } from 'mongoose';
import { User } from './user.model.js';
import { Session } from './session.model.js';
import { hashPassword, verifyPassword } from './password.js';
import { signAccessToken, generateRefreshToken, hashRefreshToken } from './tokens.js';
import { getAccessSecret } from '../../config/env.js';
import { Workspace } from '../workspaces/workspace.model.js';
import { forceDeleteWorkspace } from '../workspaces/workspace.service.js';
import type { FileStorage } from '../documents/document.storage.js';

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
}

export class EmailTakenError extends Error {
  constructor() {
    super('Email already in use');
    this.name = 'EmailTakenError';
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Invalid email or password');
    this.name = 'InvalidCredentialsError';
  }
}

export class SessionReuseError extends Error {
  constructor() {
    super('Refresh token reuse detected');
    this.name = 'SessionReuseError';
  }
}

export class InvalidSessionError extends Error {
  constructor() {
    super('Invalid or expired session');
    this.name = 'InvalidSessionError';
  }
}

export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function toUserDTO(user: {
  _id: Types.ObjectId;
  name: string;
  email: string;
  avatarUrl?: string;
}): UserDTO {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
  };
}

// ponytail: timing-safe "user not found" path — hash a throwaway secret instead
// of short-circuiting, so a wrong password and a nonexistent email cost the
// same amount of argon2 work. Computed once and cached; not a fixed constant
// so it doesn't become a crackable, hardcoded target.
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHash) dummyHash = hashPassword(generateRefreshToken().raw);
  return dummyHash;
}

export async function getUserById(userId: string): Promise<UserDTO | null> {
  const user = await User.findById(userId).catch(() => null);
  return user ? toUserDTO(user) : null;
}

export async function register(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ user: UserDTO }> {
  const existing = await User.findOne({ email: input.email });
  if (existing) throw new EmailTakenError();

  const passwordHash = await hashPassword(input.password);
  try {
    const user = await User.create({ name: input.name, email: input.email, passwordHash });
    return { user: toUserDTO(user) };
  } catch (err) {
    // race: two concurrent registers both pass the findOne check above
    if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
      throw new EmailTakenError();
    }
    throw err;
  }
}

export async function login(
  input: { email: string; password: string },
  meta: { userAgent?: string; ip?: string },
): Promise<{ accessToken: string; refreshToken: string; user: UserDTO }> {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  const hashToCheck = user ? user.passwordHash : await getDummyHash();
  const passwordValid = await verifyPassword(hashToCheck, input.password);

  if (!user || !passwordValid) throw new InvalidCredentialsError();

  const familyId = new Types.ObjectId();
  const { raw, hash } = generateRefreshToken();

  await Session.create({
    userId: user._id,
    familyId,
    refreshTokenHash: hash,
    revoked: false,
    userAgent: meta.userAgent,
    ip: meta.ip,
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
  });

  const accessToken = signAccessToken({ sub: user._id.toString() }, getAccessSecret());
  return { accessToken, refreshToken: raw, user: toUserDTO(user) };
}

export async function refresh(
  rawRefreshToken: string,
  meta: { userAgent?: string; ip?: string },
): Promise<{ accessToken: string; refreshToken: string }> {
  const hash = hashRefreshToken(rawRefreshToken);
  const now = new Date();

  // Claim the session atomically: the update only matches a session that's
  // still unrevoked and unexpired, and MongoDB guarantees only one of any
  // concurrent calls on the same token can match-and-flip it. Without this,
  // two near-simultaneous calls with the same rawRefreshToken (a replay
  // racing the legitimate request, or a client retry) could both pass a
  // find-then-check read and both rotate, silently defeating reuse
  // detection. `returnDocument: 'before'` (the default) returns the
  // pre-update document.
  const claimed = await Session.findOneAndUpdate(
    { refreshTokenHash: hash, revoked: false, expiresAt: { $gt: now } },
    { revoked: true },
    { returnDocument: 'before' },
  );

  if (!claimed) {
    // Either this hash matches no session, it's expired, or another
    // concurrent call already claimed it first — look at the current state
    // to tell "missing/expired" from "genuine replay".
    const existing = await Session.findOne({ refreshTokenHash: hash });

    // Missing or expired first: once a family has been killed by reuse
    // detection below, every session in it is stamped expired too, so a
    // second replay against any family member lands here instead of
    // re-triggering (and re-announcing) reuse detection.
    if (!existing || existing.expiresAt <= now) {
      throw new InvalidSessionError();
    }

    // existing.revoked must be true here — otherwise the atomic claim above
    // would have succeeded. This token was already rotated out (or just lost
    // the race to claim it): kill the whole family, not just this request.
    await Session.updateMany({ familyId: existing.familyId }, { revoked: true, expiresAt: now });
    throw new SessionReuseError();
  }

  const { raw, hash: newHash } = generateRefreshToken();
  await Session.create({
    userId: claimed.userId,
    familyId: claimed.familyId,
    refreshTokenHash: newHash,
    revoked: false,
    userAgent: meta.userAgent,
    ip: meta.ip,
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
  });

  const accessToken = signAccessToken({ sub: claimed.userId.toString() }, getAccessSecret());
  return { accessToken, refreshToken: raw };
}

export async function logout(rawRefreshToken: string): Promise<void> {
  const hash = hashRefreshToken(rawRefreshToken);
  await Session.updateOne({ refreshTokenHash: hash }, { revoked: true });
}

// The caller is already authenticated (an access token was required to reach
// this), so unlike login there's no dummy-hash branch here — there's no
// nonexistent-user case to make indistinguishable from a wrong password.
export async function deleteOwnAccount(
  userId: string,
  currentPassword: string,
  deps: { storage: FileStorage },
): Promise<void> {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new InvalidCredentialsError();
  }

  // Session.userId is a typed ObjectId field (session.model.ts), not a plain
  // string like Workspace's — casting userId to ObjectId here is correct and
  // required for the query to match, unlike the workspaceId case that bit
  // deleteWorkspace/forceDeleteWorkspace.
  const userObjectId = new Types.ObjectId(userId);

  // Revoke sessions now, before the (potentially slow) workspace cascade
  // below — otherwise another of this account's own active sessions could
  // call /auth/refresh mid-cascade and mint a brand-new, unrevoked session
  // row that the single sweep used to run only after the loop. Sweeping
  // here first shrinks that race window from "the whole cascade" to just
  // the gap between this call and the second sweep below.
  await Session.updateMany({ userId: userObjectId }, { revoked: true });

  const workspaces = await Workspace.find({ ownerId: userId }).select('_id');
  for (const ws of workspaces) {
    await forceDeleteWorkspace(userId, ws._id.toString(), deps);
  }

  // Sweep again immediately before deleting the user row, to catch any
  // session created in the narrow remaining window between the first sweep
  // and here (e.g. a refresh that started just before it and committed just
  // after).
  await Session.updateMany({ userId: userObjectId }, { revoked: true });

  await User.findByIdAndDelete(userId);
}
