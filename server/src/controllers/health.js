import { dbStatus } from '../db.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const show = asyncHandler(async (_req, res) => {
  const db = dbStatus();
  const ok = db === 'connected';
  if (!ok) {
    res.status(503).json({ db: 'down' });
    return;
  }
  res.status(200).json({ ok: true, db });
});
