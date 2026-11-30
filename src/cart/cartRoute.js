export function shouldCloseCartForPathChange(previousPathname, pathname) {
  return previousPathname !== null && previousPathname !== pathname;
}
