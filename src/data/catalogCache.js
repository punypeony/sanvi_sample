const byId = new Map();
let version = 0;
let completeCatalogIds = null;
const listeners = new Set();

export function rememberProducts(list, { complete = false } = {}) {
  if (!list?.length) return;
  if (complete) completeCatalogIds = new Set(list.map((product) => product?.id).filter(Boolean));
  for (const product of list) {
    if (product?.id) byId.set(product.id, product);
  }
  version += 1;
  listeners.forEach((fn) => fn());
}

export function catalogContains(id) {
  return completeCatalogIds === null || completeCatalogIds.has(id);
}

export function cachedProduct(id) {
  return byId.get(id) || null;
}

export function getCatalogVersion() {
  return version;
}

export function subscribeCatalog(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
