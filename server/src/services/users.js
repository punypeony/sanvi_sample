import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AdminRosterLock } from '../models/AdminRosterLock.js';
import { AuditLog } from '../models/AuditLog.js';
import { Cart } from '../models/Cart.js';
import { Order } from '../models/Order.js';
import { Review } from '../models/Review.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { canonicalEmail, gmailEmailIssue, normalizeEmail } from '../utils/gmail.js';
import { generatePassword, hashPassword } from '../utils/password.js';
import { HttpError } from '../utils/httpError.js';
import { publicUser } from './auth.js';
import { recordAudit } from './audit.js';

const staleMessage = 'This user was changed by someone else, reload';
const duplicateMessage = 'An account with this Gmail already exists';

async function withAdminRosterLock(operation) {
  const token = randomBytes(16).toString('hex');
  let acquired = false;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const now = new Date();
    try {
      const lock = await AdminRosterLock.findOneAndUpdate(
        { _id: 'active-admin-roster', expiresAt: { $lte: now } },
        { $set: { token, expiresAt: new Date(now.getTime() + 60_000) } },
        { upsert: true, returnDocument: 'after' },
      );
      if (lock?.token === token) {
        acquired = true;
        break;
      }
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (!acquired) throw new HttpError(503, 'User management is busy. Try again.');
  try {
    return await operation();
  } finally {
    await AdminRosterLock.deleteOne({ _id: 'active-admin-roster', token });
  }
}

function summary(user) {
  return `name=${user.name}; email=${user.email}; role=${user.role}; active=${user.isActive}`;
}

function objectId(id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'User not found.');
  return new mongoose.Types.ObjectId(id);
}

async function findVersioned(id, expectedUpdatedAt) {
  const _id = objectId(id);
  const user = await User.findById(_id);
  if (!user || user.deletedAt) throw new HttpError(404, 'User no longer exists.');
  if (user.updatedAt?.toISOString() !== new Date(expectedUpdatedAt).toISOString()) {
    throw new HttpError(409, staleMessage, undefined, 'STALE_USER');
  }
  return user;
}

async function assertEmailAvailable(email, exceptId) {
  const match = await User.findOne({ canonicalEmail: canonicalEmail(email), _id: { $ne: exceptId } }).select('_id');
  if (match) throw new HttpError(409, duplicateMessage, undefined, 'DUPLICATE_GMAIL');
}

async function assertCanRemoveAdmin(user) {
  if (user.role === 'admin' && user.isActive) {
    const count = await User.countDocuments({ role: 'admin', isActive: true, deletedAt: null });
    if (count <= 1) throw new HttpError(409, 'The last active admin cannot be demoted, deactivated, or deleted.', undefined, 'LAST_ADMIN');
  }
}

export async function listUsers(query) {
  const match = {};
  if (query.status === 'deleted') match.deletedAt = { $ne: null };
  else {
    match.deletedAt = null;
    match.isActive = query.status === 'active';
  }
  if (query.role) match.role = query.role;
  if (query.q) {
    const escaped = query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    match.$or = [
      { name: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ];
  }
  const direction = query.direction === 'asc' ? 1 : -1;
  const sort = query.sort === 'name' ? { name: direction, _id: 1 }
    : query.sort === 'lastOrder' ? { lastOrderAt: direction, _id: 1 }
      : { createdAt: direction, _id: 1 };
  const skip = (query.page - 1) * query.pageSize;
  const [rows, total] = await Promise.all([
    User.aggregate([
      { $match: match },
      { $lookup: { from: Order.collection.name, localField: '_id', foreignField: 'userId', as: 'userOrders' } },
      { $addFields: { orderCount: { $size: '$userOrders' }, lastOrderAt: { $max: '$userOrders.createdAt' } } },
      { $sort: sort },
      { $skip: skip },
      { $limit: query.pageSize },
      { $project: { userOrders: 0, passwordHash: 0, resetTokenHash: 0, resetExpires: 0 } },
    ]),
    User.countDocuments(match),
  ]);
  return {
    users: rows.map((user) => ({ ...publicUser(user), orderCount: user.orderCount, lastOrderAt: user.lastOrderAt || null })),
    page: query.page,
    pageSize: query.pageSize,
    total,
    pages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function getUser(id) {
  const _id = objectId(id);
  const user = await User.findById(_id).lean();
  if (!user) throw new HttpError(404, 'User no longer exists.');
  const [orders, reviews, audit] = await Promise.all([
    Order.find({ userId: _id }).sort({ createdAt: -1 }).lean(),
    Review.find({ userId: _id }).sort({ createdAt: -1 }).lean(),
    AuditLog.find({ target: `user:${id}` }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);
  const actors = await User.find({ _id: { $in: audit.map((row) => row.actorId) } }).select('_id email').lean();
  const actorById = new Map(actors.map((actor) => [String(actor._id), actor.email]));
  return {
    user: { ...publicUser(user), canonicalEmail: undefined },
    orders: orders.map((order) => ({ orderNumber: order.orderNumber, total: order.total, status: order.status, createdAt: order.createdAt })),
    reviews: reviews.map((review) => ({ id: review.id, productId: review.productId, rating: review.rating, status: review.status, createdAt: review.createdAt })),
    audit: audit.map((row) => ({
      id: String(row._id), action: row.action, target: row.target, before: row.before, after: row.after,
      actor: actorById.get(String(row.actorId)) || 'Unknown', createdAt: row.createdAt,
    })),
  };
}

export async function createUser(body, actorId) {
  const email = normalizeEmail(body.email);
  await assertEmailAvailable(email);
  const generatedPassword = body.generate ? generatePassword() : undefined;
  const rawPassword = generatedPassword || body.password;
  const user = new User({
    name: body.name, email, canonicalEmail: canonicalEmail(email), phone: body.phone || '',
    role: body.role, passwordHash: await hashPassword(rawPassword), isActive: true, placeholder: false,
  });
  try {
    await user.save();
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, duplicateMessage, undefined, 'DUPLICATE_GMAIL');
    throw error;
  }
  await recordAudit({ actorId, action: 'user.create', target: `user:${user._id}`, after: summary(user) });
  return { user: publicUser(user), generatedPassword };
}

async function updateUserLocked({ id, body, actor }) {
  const user = await findVersioned(id, body.expectedUpdatedAt);
  const self = String(user._id) === String(actor._id);
  if (self && (body.role !== user.role || body.isActive !== user.isActive)) {
    throw new HttpError(409, 'You cannot change your own role or deactivate your account.', undefined, 'SELF_ADMIN_CHANGE');
  }
  if ((user.role === 'admin' && body.role !== 'admin') || (user.isActive && !body.isActive)) await assertCanRemoveAdmin(user);
  const email = normalizeEmail(body.email);
  if (email !== user.email) {
    const issue = gmailEmailIssue(email);
    if (issue) throw new HttpError(422, issue, undefined, 'VALIDATION_ERROR');
    await assertEmailAvailable(email, user._id);
  }
  const before = summary(user);
  const next = await User.findOneAndUpdate(
    { _id: user._id, updatedAt: user.updatedAt, deletedAt: null },
    { $set: {
      name: body.name, email, canonicalEmail: canonicalEmail(email), phone: body.phone || '',
      role: body.role, isActive: body.isActive,
    } },
    { returnDocument: 'after', runValidators: true },
  );
  if (!next) throw new HttpError(409, staleMessage, undefined, 'STALE_USER');
  if (body.role !== user.role || !next.isActive) await Session.deleteMany({ userId: next._id });
  await recordAudit({ actorId: actor._id, action: 'user.update', target: `user:${next._id}`, before, after: summary(next) });
  return { user: publicUser(next) };
}

export async function updateUser(input) {
  return withAdminRosterLock(() => updateUserLocked(input));
}

export async function resetUserPassword({ id, expectedUpdatedAt, actorId }) {
  const user = await findVersioned(id, expectedUpdatedAt);
  const generatedPassword = generatePassword();
  const updated = await User.updateOne(
    { _id: user._id, updatedAt: user.updatedAt },
    { $set: { passwordHash: await hashPassword(generatedPassword) }, $unset: { resetTokenHash: 1, resetExpires: 1 } },
  );
  if (!updated.modifiedCount) throw new HttpError(409, staleMessage, undefined, 'STALE_USER');
  await Session.deleteMany({ userId: user._id });
  await recordAudit({ actorId, action: 'user.password.reset', target: `user:${user._id}`, before: 'password unchanged', after: 'password reset; sessions invalidated' });
  return { generatedPassword };
}

async function deleteUserLocked({ id, body, actor }) {
  const user = await findVersioned(id, body.expectedUpdatedAt);
  if (String(user._id) === String(actor._id)) throw new HttpError(409, 'You cannot delete your own account.', undefined, 'SELF_DELETE');
  if (normalizeEmail(body.email) !== user.email) throw new HttpError(422, 'Type the user email exactly to confirm deletion.');
  await assertCanRemoveAdmin(user);
  const before = summary(user);
  const orderCount = await Order.countDocuments({ userId: user._id });
  const idText = String(user._id);
  let deleted;
  if (orderCount > 0) {
    const anonymizedEmail = `deleted-${idText}@invalid.invalid`;
    const result = await User.updateOne(
      { _id: user._id, updatedAt: user.updatedAt, deletedAt: null },
      {
        $set: {
          name: 'Deleted user', email: anonymizedEmail, canonicalEmail: canonicalEmail(anonymizedEmail),
          phone: '', addresses: [], isActive: false, deletedAt: new Date(), placeholder: false,
        },
        $unset: { resetTokenHash: 1, resetExpires: 1 },
      },
    );
    if (!result.modifiedCount) throw new HttpError(409, staleMessage, undefined, 'STALE_USER');
    deleted = 'anonymized; order snapshots retained';
  } else {
    const result = await User.deleteOne({ _id: user._id, updatedAt: user.updatedAt });
    if (!result.deletedCount) throw new HttpError(409, staleMessage, undefined, 'STALE_USER');
    deleted = 'hard deleted; no orders existed';
  }
  await Promise.all([
    Session.deleteMany({ userId: user._id }),
    Cart.deleteOne({ userId: user._id }),
  ]);
  await recordAudit({ actorId: actor._id, action: 'user.delete', target: `user:${idText}`, before, after: deleted });
  return { deleted: true, anonymized: orderCount > 0 };
}

export async function deleteUser(input) {
  return withAdminRosterLock(() => deleteUserLocked(input));
}
