import mongoose from 'mongoose';
import { config } from './config/index.js';
import { ensureReviewMigration } from './services/reviews.js';

mongoose.set('strictQuery', true);
mongoose.set('bufferCommands', false);

let dbState = 'unknown';
let retryLoop = null;
let stopped = false;
let monitorRequested = false;

function waitForRetry(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function updateState(next) {
  if (dbState === next) return;
  dbState = next;
  if (config.env === 'test') return;
  if (next === 'connected') console.info('[db] MongoDB connected.');
  else if (next === 'down') console.warn('[db] MongoDB unavailable. Start MongoDB with `docker compose up -d` or start your local mongod.');
}

let migrationLogWritten = false;
function migrateOnConnection() {
  updateState('connected');
  void ensureReviewMigration().then(() => {
    if (!migrationLogWritten) { migrationLogWritten = true; console.info('[reviews] startup migration complete.'); }
  }).catch((error) => console.error('[reviews] startup migration failed:', error.message));
}
mongoose.connection.on('connected', migrateOnConnection);
mongoose.connection.on('reconnected', migrateOnConnection);
mongoose.connection.on('disconnected', () => {
  updateState('down');
  if (monitorRequested && !stopped) void startDbMonitor();
});
mongoose.connection.on('error', () => {
  if (mongoose.connection.readyState !== 1) {
    updateState('down');
    if (monitorRequested && !stopped) void startDbMonitor();
  }
});

export function connectDb() {
  return mongoose.connect(config.mongoUri);
}

export function startDbMonitor() {
  if (stopped) stopped = false;
  monitorRequested = true;
  if (retryLoop) return retryLoop;
  retryLoop = (async () => {
    let backoff = 500;
    while (!stopped && mongoose.connection.readyState !== 1) {
      if (mongoose.connection.readyState === 2 || mongoose.connection.readyState === 3) {
        await waitForRetry(backoff);
        continue;
      }
      try {
        await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 1500 });
        updateState('connected');
      } catch {
        updateState('down');
        await waitForRetry(backoff);
        backoff = Math.min(backoff * 2, 10_000);
      }
    }
  })().finally(() => {
    retryLoop = null;
    if (monitorRequested && !stopped && mongoose.connection.readyState !== 1) void startDbMonitor();
  });
  return retryLoop;
}

export function disconnectDb() {
  return mongoose.disconnect();
}

export async function stopDbMonitor() {
  stopped = true;
  await mongoose.disconnect();
}

export function dbStatus() {
  return mongoose.connection.readyState === 1 ? 'connected' : 'down';
}
