import mongoose from 'mongoose';

const adminRosterLockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  token: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

export const AdminRosterLock = mongoose.model('AdminRosterLock', adminRosterLockSchema);
