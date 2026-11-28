// Only anonymous cart lines may be merged into a newly signed-in account.
// A line set already tagged to another account must never cross that boundary.
export function cartLinesForAccount(lines, storedOwnerId, userId) {
  if (storedOwnerId && storedOwnerId !== userId) return [];
  return lines;
}

export function discardLegacyUnownedCart(cart) {
  // Older builds could erase ownerId during sign-out while retaining that
  // account's lines. Without an owner tag those lines cannot be trusted.
  return cart?.version !== 2 && !cart?.ownerId;
}
