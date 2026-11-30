import { HttpError } from '../utils/httpError.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { sendPasswordReset } from '../providers/email.js';
import { hashToken, newToken, SESSION_MS } from '../utils/session.js';
import { canonicalEmail, normalizeEmail } from '../utils/gmail.js';

const RESET_MS = 30 * 60 * 1000;
let dummyHash = '';

async function passwordMatches(user, password) {
  if (!dummyHash) dummyHash = await hashPassword('not-a-real-password');
  try {
    return await verifyPassword(user?.passwordHash || dummyHash, password);
  } catch {
    return false;
  }
}

export function publicUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    phone: user.phone || '',
    role: user.role,
    isActive: user.isActive,
    deletedAt: user.deletedAt || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastSignInAt: user.lastSignInAt || null,
    addresses: (user.addresses || []).map((item) => ({
      label: item.label,
      line1: item.line1,
      city: item.city,
      region: item.region,
      postal: item.postal,
      country: item.country,
    })),
  };
}

export async function presentUser(user) {
  return publicUser(user);
}

export async function openSession(user) {
  const token = newToken();
  await Session.create({
    userId: user._id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + SESSION_MS),
  });
  return token;
}

export async function login({ email, password }) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const matches = await passwordMatches(user, password);
  if (!user || !user.isActive || user.deletedAt || !matches) {
    throw new HttpError(401, 'Email or password is wrong.');
  }
  user.lastSignInAt = new Date();
  await user.save();
  return user;
}

export async function logout(sessionDoc) {
  if (sessionDoc) await Session.deleteOne({ _id: sessionDoc._id });
}

export async function register({ name, email, password }) {
  const normalizedEmail = normalizeEmail(email);
  const uniqueEmail = canonicalEmail(normalizedEmail);
  const existing = await User.findOne({ canonicalEmail: uniqueEmail });
  if (existing) throw new HttpError(409, 'An account with this Gmail already exists', undefined, 'DUPLICATE_GMAIL');
  try {
    return await User.create({
      email: normalizedEmail,
      canonicalEmail: uniqueEmail,
      name,
      passwordHash: await hashPassword(password),
      role: 'customer',
      isActive: true,
      placeholder: false,
    });
  } catch (error) {
    if (error?.code === 11000 || error?.cause?.code === 11000) {
      throw new HttpError(409, 'An account with this Gmail already exists', undefined, 'DUPLICATE_GMAIL');
    }
    throw error;
  }
}

export async function changePassword({ userId, sessionId, current, next }) {
  const user = await User.findById(userId).select('+passwordHash');
  const matches = await verifyPassword(user.passwordHash, current);
  if (!matches) throw new HttpError(400, 'The current password is wrong.');
  await User.updateOne(
    { _id: user._id },
    {
      $set: { passwordHash: await hashPassword(next) },
      $unset: { resetTokenHash: 1, resetExpires: 1 },
    },
  );
  await Session.deleteMany({ userId: user._id, _id: { $ne: sessionId } });
}

export async function requestPasswordReset(email) {
  const normalized = normalizeEmail(email);
  const user = await User.findOne({ email: normalized, isActive: true });
  if (!user) return;
  const token = newToken();
  await User.updateOne(
    { _id: user._id },
    { $set: { resetTokenHash: hashToken(token), resetExpires: new Date(Date.now() + RESET_MS) } },
  );
  sendPasswordReset({ email: normalized, token });
}

export async function resetPassword({ token, password }) {
  const user = await User.findOneAndUpdate(
    {
      resetTokenHash: hashToken(token),
      resetExpires: { $gt: new Date() },
      isActive: true,
    },
    {
      $set: { passwordHash: await hashPassword(password) },
      $unset: { resetTokenHash: 1, resetExpires: 1 },
    },
    { returnDocument: 'after', projection: { _id: 1 } },
  );
  if (!user) throw new HttpError(400, 'That reset link is invalid or expired.');
  await Session.deleteMany({ userId: user._id });
}
