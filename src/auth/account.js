import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { adoptUser, releaseUser } from '../cart/useCart';
import { COLORWAYS_BY_ID, DEFAULT_COLORWAY_ID } from '../three/colorways';

const COLOR_STORAGE_KEY = 'noir-color';

export function useAccount() {
  return useQuery({
    queryKey: ['account'],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      try {
        return await api('/api/auth/me');
      } catch (error) {
        if (error.status === 401) return null;
        throw error;
      }
    },
  });
}

export function useAccountSync() {
  const account = useAccount();
  useEffect(() => {
    if (!account.isSuccess) return undefined;
    if (account.data) adoptUser(account.data).catch(() => {});
    else releaseUser();
    return undefined;
  }, [account.isSuccess, account.data]);
}

export function useSignOut() {
  const location = useLocation();
  return async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    let colorId = DEFAULT_COLORWAY_ID;
    try {
      const fromUrl = location.pathname.startsWith('/shop') ? null : new URLSearchParams(location.search).get('color');
      const saved = window.localStorage.getItem(COLOR_STORAGE_KEY);
      if (fromUrl && COLORWAYS_BY_ID[fromUrl]) colorId = fromUrl;
      else if (saved && COLORWAYS_BY_ID[saved]) colorId = saved;
    } catch {
      // Use the default color when browser storage is unavailable.
    }
    const params = new URLSearchParams({ color: colorId });
    try {
      for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
        const key = sessionStorage.key(index);
        if (key?.startsWith('sanvi-review-prompt-session:')) sessionStorage.removeItem(key);
      }
    } catch { /* session storage is optional */ }
    releaseUser();
    // A full navigation avoids RequireUser racing the sign-out and redirecting
    // back to /account before the router processes the public home route.
    window.location.replace(`/?${params.toString()}`);
  };
}
