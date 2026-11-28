import { Navigate, useLocation } from 'react-router';
import { useAccount } from './account';

export default function RequireUser({ children }) {
  const location = useLocation();
  const account = useAccount();
  if (account.isPending) return <p className="sr-only">Loading</p>;
  if (!account.data) {
    const params = new URLSearchParams(location.search);
    params.set('auth', 'signin');
    return <Navigate to={`${location.pathname}?${params.toString()}${location.hash}`} replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  }
  return children;
}
