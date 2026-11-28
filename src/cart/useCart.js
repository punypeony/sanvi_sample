import { useSyncExternalStore } from 'react';
import { api } from '../api/client';
import { cachedProduct, catalogContains, getCatalogVersion, subscribeCatalog } from '../data/catalogCache';
import { flagship, getProductById } from '../data/products';
import { FREE_SHIPPING_AT, SHIPPING_PLACEHOLDER } from '../../shared/shipping.js';
import { cartLinesForAccount, discardLegacyUnownedCart } from './cartOwnership';

// Cart seam. Components talk to this module and nothing else.
// Guests stay in localStorage. A signed-in shopper merges with the server cart.
// The stored shape is:
//   { lines: [{ productId: string, colorId: string, quantity: number }], ownerId }
// Older saves have no productId. Those lines are the flagship.

const STORAGE_KEY = 'noir-cart';
export const QTY_CAP = 9;
export { FREE_SHIPPING_AT, SHIPPING_PLACEHOLDER };

let ownerId = null;
let syncedFor = null;
let generation = 0;
let adopting = null;
let chain = Promise.resolve();
let pendingSyncs = 0;
let pendingMerges = 0;
let syncState = { pending: false, merging: false, error: null, errorKind: null, userId: null };
let lastAddedLine = null;
const syncListeners = new Set();

function updateSyncState(error = null, errorKind = null) {
  syncState = { pending: pendingSyncs > 0, merging: pendingMerges > 0, error, errorKind, userId: syncedFor };
  syncListeners.forEach((fn) => fn());
}

function beginSync(kind) {
  pendingSyncs += 1;
  if (kind === 'merge') pendingMerges += 1;
  updateSyncState();
}

function finishSync(kind, error = null) {
  pendingSyncs = Math.max(0, pendingSyncs - 1);
  if (kind === 'merge') pendingMerges = Math.max(0, pendingMerges - 1);
  updateSyncState(error, error ? kind : null);
}

function productFor(id) {
  if (!catalogContains(id)) return null;
  return cachedProduct(id) || getProductById(id) || null;
}

function normalize(line) {
  if (!line) return null;
  const quantity = Math.min(QTY_CAP, Math.max(1, Math.round(Number(line.quantity)) || 1));
  const productId = line.productId || flagship?.id;
  if (!productId || !line.colorId) return null;
  const product = productFor(productId);
  if (!product) {
    return { productId: String(productId), colorId: String(line.colorId), quantity };
  }
  const color = product.colorways.find((item) => item.id === line.colorId);
  if (!color) return null;
  return { productId: product.id, colorId: color.id, quantity };
}

function loadStored() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.lines)) return [];
    if (discardLegacyUnownedCart(data)) return [];
    if (typeof data.ownerId === 'string') ownerId = data.ownerId;
    return data.lines.map(normalize).filter(Boolean);
  } catch {
    return [];
  }
}

function writeCart() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, lines, ownerId }));
  } catch {
    /* storage can be blocked; the cart still works for this visit */
  }
}

let lines = loadStored();
const listeners = new Set();
let cartOpen = false;
const openListeners = new Set();

function queueSync() {
  if (!ownerId) return Promise.resolve();
  const snapshot = lines.map((line) => ({ ...line }));
  const id = ownerId;
  beginSync('write');
  const operation = chain.catch(() => {}).then(async () => {
    if (ownerId !== id) return;
    await api('/api/cart', { method: 'PUT', body: JSON.stringify({ lines: snapshot }) });
  });
  chain = operation.catch(() => {});
  return operation.then((result) => { finishSync('write'); return result; }, (error) => { finishSync('write', error); throw error; });
}

function commit({ sync = true } = {}) {
  writeCart();
  listeners.forEach((fn) => fn());
  if (sync && ownerId) {
    const operation = queueSync();
    operation.catch(() => {});
    return operation;
  }
  return undefined;
}

export function getCart() {
  return lines;
}

export function subscribeCart(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function addToCart(productId, colorId, quantity) {
  const line = normalize({ productId, colorId, quantity });
  if (!line) return getCart();
  const next = lines.map((item) => ({ ...item }));
  const found = next.find((item) => item.productId === line.productId && item.colorId === line.colorId);
  if (found) found.quantity = Math.min(QTY_CAP, found.quantity + line.quantity);
  else next.push(line);
  lines = next;
  lastAddedLine = { key: `${line.productId}:${line.colorId}`, at: Date.now() };
  commit();
  return lines;
}

export function setLineQuantity(productId, colorId, quantity) {
  const qty = Math.round(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1) return removeLine(productId, colorId);
  const previous = lines;
  const next = lines.map((item) => ({ ...item }));
  const found = next.find((item) => item.productId === productId && item.colorId === colorId);
  if (!found) return getCart();
  found.quantity = Math.min(QTY_CAP, qty);
  lines = next;
  const operation = commit();
  if (!operation) return Promise.resolve(lines);
  return operation.catch((error) => {
    if (lines === next) {
      lines = previous;
      commit({ sync: false });
    }
    throw error;
  });
}

export function removeLine(productId, colorId) {
  const next = lines.filter((item) => !(item.productId === productId && item.colorId === colorId));
  if (next.length === lines.length) return getCart();
  lines = next;
  commit();
  return lines;
}

export function clearCart() {
  lines = [];
  commit();
}

// Merge keeps the larger quantity when both sides have the same line, so a
// second sign-in does not double it.
export async function adoptUser(user) {
  if (!user?.id) return;
  if (ownerId && ownerId !== user.id) {
    // localStorage can outlive an account session. Never merge another
    // account's cached lines into the current account.
    lines = cartLinesForAccount(lines, ownerId, user.id);
    ownerId = null;
    syncedFor = null;
    generation += 1;
    adopting = null;
    commit({ sync: false });
  }
  if (syncedFor === user.id) return;
  if (adopting) return adopting;
  const start = generation;
  beginSync('merge');
  adopting = (async () => {
    try {
      const data = await api('/api/cart/merge', {
        method: 'POST',
        body: JSON.stringify({ lines: lines.map((line) => ({ ...line })) }),
      });
      if (start !== generation) { finishSync('merge'); return; }
      lines = (data.lines || []).map((line) => ({
        productId: line.productId,
        colorId: line.colorId,
        quantity: line.quantity,
      }));
      ownerId = user.id;
      syncedFor = user.id;
      commit({ sync: false });
      finishSync('merge');
    } catch (error) {
      finishSync('merge', error);
      throw error;
    }
  })().finally(() => {
    adopting = null;
  });
  return adopting;
}

export function releaseUser() {
  generation += 1;
  syncedFor = null;
  adopting = null;
  if (ownerId) {
    ownerId = null;
    // Account-owned lines must not become a guest cart after sign-out. The
    // server keeps that account's cart; a future sign-in merges it back.
    lines = [];
    commit({ sync: false });
  }
  updateSyncState();
}

export function describeLine(line) {
  const item = productFor(line.productId);
  const color = item?.colorways.find((entry) => entry.id === line.colorId) || null;
  const unit = color ? color.price : 0;
  return {
    item,
    color,
    name: item ? item.name : line.productId,
    colorName: color ? color.name : line.colorId,
    unit,
    total: unit * line.quantity,
    image: item?.images[0] || null,
    category: item?.category || 'headphones',
    stock: color?.stock || 'out_of_stock',
    stockCount: Number.isFinite(color?.stockCount) ? color.stockCount : null,
    available: Boolean(item && color && color.stock !== 'out_of_stock'),
  };
}

export function summarize(list) {
  const subtotal = list.reduce((sum, line) => sum + describeLine(line).total, 0);
  const shipping = subtotal === 0 || subtotal >= FREE_SHIPPING_AT ? 0 : SHIPPING_PLACEHOLDER;
  return { subtotal, shipping, total: subtotal + shipping };
}

export function getCartOpen() {
  return cartOpen;
}

export function subscribeCartOpen(fn) {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

export function setCartOpen(next) {
  if (next === cartOpen) return;
  cartOpen = next;
  openListeners.forEach((fn) => fn());
}

export function useCart() {
  const snapshot = useSyncExternalStore(subscribeCart, getCart, getCart);
  useSyncExternalStore(subscribeCatalog, getCatalogVersion, getCatalogVersion);
  const count = snapshot.reduce((sum, line) => sum + line.quantity, 0);
  return { lines: snapshot, count, lastAddedLine, addToCart, setLineQuantity, removeLine };
}

export function useCartSyncStatus() {
  return useSyncExternalStore((fn) => { syncListeners.add(fn); return () => syncListeners.delete(fn); }, () => syncState, () => syncState);
}

export function retryCartSync() {
  return queueSync();
}

export function useCartOpen() {
  return useSyncExternalStore(subscribeCartOpen, getCartOpen, getCartOpen);
}
