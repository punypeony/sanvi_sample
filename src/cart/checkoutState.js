export function checkoutState({ lineCount, accountPending, userId, syncedUserId, syncErrorKind }) {
  if (accountPending) return 'loading';
  if (userId && userId !== syncedUserId) return syncErrorKind === 'merge' ? 'merge-error' : 'loading';
  return lineCount > 0 ? 'ready' : 'empty';
}
