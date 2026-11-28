import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { api } from '../api/client';
import { AuthCard } from '../components/AuthCard';
import { useAccount } from '../auth/account';
import OrderView from '../orders/OrderView';
import PageReady from './PageReady';

export default function OrderStatus() {
  const { orderNumber } = useParams();
  const location = useLocation();
  const account = useAccount();
  const seededOrder = location.state?.order;
  const seeded = seededOrder?.orderNumber && seededOrder.orderNumber === orderNumber ? seededOrder : null;
  const owned = useQuery({
    queryKey: ['order', orderNumber, account.data?.id || 'account'],
    enabled: Boolean(orderNumber) && !seeded && account.isSuccess && Boolean(account.data),
    retry: false,
    queryFn: async () => {
      try {
        return await api(`/api/account/orders/${encodeURIComponent(orderNumber)}`);
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
  });
  const order = seeded || owned.data || null;

  if (!orderNumber && account.isSuccess) {
    return account.data ? <Navigate to="/account#orders" replace /> : <Navigate to="/?auth=signin" replace state={{ from: '/account#orders' }} />;
  }
  if (orderNumber && account.isSuccess && !account.data && !seeded) {
    return <Navigate to="/?auth=signin" replace state={{ from: `${location.pathname}${location.search}${location.hash}` }} />;
  }

  return (
    <article className="route-page auth-page">
      <AuthCard className={order ? 'auth-card--order' : ''}>
        <p className="route-kicker">Order</p>
        <h1>{order ? order.orderNumber : 'Order status'}</h1>
        {account.isPending || owned.isPending ? <p role="status">Checking your order…</p> : null}
        {owned.isError ? <p className="form-alert" role="alert">{owned.error.message}</p> : null}
        {order ? <OrderView order={order} /> : null}
        {orderNumber && !account.isPending && !owned.isPending && !order && !owned.isError ? (
          <p className="route-lead">This order isn’t available from this account. Sign in to the account used for the order or contact support.</p>
        ) : null}
        <nav className="auth-links auth-links--single" aria-label="Account navigation">
          <Link to={account.data ? '/account#orders' : '/?auth=signin'}>Go to your account</Link>
          <Link to="/shop">Back to the shop</Link>
        </nav>
      </AuthCard>
      <PageReady title={order ? `${order.orderNumber} — SANVI Audio` : 'Order status — SANVI Audio'} description="Order status for a SANVI Audio purchase." />
    </article>
  );
}
