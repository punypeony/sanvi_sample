import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, Package, ShoppingBag, Star, Users, Wallet } from 'lucide-react';
import { api } from '../api/client';
import PageReady from '../pages/PageReady';
import { money } from './format';
import { ErrorText } from './ui';

const STATUSES = ['pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
const shortDate = (value) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(value));

function RevenueChart({ recent }) {
  const points = [...recent].reverse();
  if (!points.length) return <div className="admin-chart-empty"><span className="admin-chart-icon"><Wallet size={19} /></span><h3>No orders yet</h3><p>Your order activity will appear here when your first sale comes in.</p></div>;
  const values = points.map((order) => order.total || 0);
  const max = Math.max(1, ...values);
  const coordinates = values.map((value, index) => `${32 + index * (536 / Math.max(1, values.length - 1))},${166 - ((value / max) * 122)}`).join(' ');
  const area = `32,166 ${coordinates} ${32 + (values.length - 1) * (536 / Math.max(1, values.length - 1))},166`;
  return <div className="admin-chart-wrap"><svg className="admin-chart" viewBox="0 0 600 200" role="img" aria-labelledby="revenue-chart-title revenue-chart-desc"><title id="revenue-chart-title">Revenue across recent orders</title><desc id="revenue-chart-desc">A line chart of the most recent {points.length} orders, ordered by date. Values are order totals.</desc><defs><linearGradient id="admin-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#dfc28a" stopOpacity=".2" /><stop offset="100%" stopColor="#dfc28a" stopOpacity="0" /></linearGradient></defs>{[44, 84, 124, 166].map((y) => <line key={y} x1="24" x2="580" y1={y} y2={y} stroke="currentColor" opacity=".08" />)}<polygon points={area} fill="url(#admin-chart-fill)" /><polyline points={coordinates} fill="none" stroke="#dfc28a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />{points.map((item, index) => <g key={item.orderNumber}><circle cx={32 + index * (536 / Math.max(1, points.length - 1))} cy={166 - ((values[index] / max) * 122)} r="4" fill="#dfc28a" /><title>{`${shortDate(item.createdAt)}: ${money(item.total)}`}</title></g>)}</svg><div className="admin-chart-dates"><span>{shortDate(points[0].createdAt)}</span><span>{shortDate(points.at(-1).createdAt)}</span></div><details className="admin-chart-data"><summary>View chart data</summary><ul>{points.map((order) => <li key={order.orderNumber}>{shortDate(order.createdAt)} · {order.orderNumber} · {money(order.total)}</li>)}</ul></details></div>;
}

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    api('/api/admin/dashboard').then((next) => { if (live) { setData(next); setError(''); } }).catch((err) => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [refresh]);
  const max = data ? Math.max(1, ...STATUSES.map((status) => data.byStatus[status] || 0)) : 1;
  return <>
    <PageReady title="Overview — SANVI Admin" description="Store activity, orders, and inventory." />
    {error && <div className="admin-error-panel"><ErrorText>{error}</ErrorText><button className="admin-quiet" type="button" onClick={() => { setError(''); setRefresh((value) => value + 1); }}>Retry</button></div>}
    {!data && !error && <div className="admin-kpis" aria-label="Loading dashboard"><div className="admin-skeleton" /><div className="admin-skeleton" /><div className="admin-skeleton" /><div className="admin-skeleton" /></div>}
    {data && <>
      <div className="admin-kpis">
        <article className="admin-kpi"><span className="admin-kpi-icon"><Wallet size={18} /></span><span className="admin-kpi-label">Collected revenue</span><strong>{money(data.revenue)}</strong><small>Cash received for delivered orders</small></article>
        <article className="admin-kpi"><span className="admin-kpi-icon"><ShoppingBag size={18} /></span><span className="admin-kpi-label">Total orders</span><strong>{data.orderCount.toLocaleString()}</strong><small>{data.byStatus.pending || 0} awaiting confirmation</small></article>
        <article className="admin-kpi"><span className="admin-kpi-icon"><Package size={18} /></span><span className="admin-kpi-label">Low stock</span><strong>{data.lowStock.length.toLocaleString()}</strong><small>Colorways at or below the stock threshold</small></article>
        <article className="admin-kpi"><span className="admin-kpi-icon"><Star size={18} /></span><span className="admin-kpi-label">Reviews to check</span><strong>{data.pendingReviews.toLocaleString()}</strong><small>Waiting for moderation</small></article>
      </div>
      <div className="admin-dashboard-grid">
        <section className="admin-panel admin-revenue-panel"><div className="admin-panel-head"><div><span className="admin-eyebrow">SALES ACTIVITY</span><h2>Recent order value</h2></div><Link to="/admin/orders" className="admin-text-link">All orders <ArrowUpRight size={15} /></Link></div><p className="admin-muted">Latest orders, shown as order totals. Collected revenue only includes paid orders.</p><RevenueChart recent={data.recent || []} /></section>
        <section className="admin-panel admin-attention"><div className="admin-panel-head"><div><span className="admin-eyebrow">NEXT UP</span><h2>Needs attention</h2></div></div><Link className="admin-attention-row" to="/admin/orders?status=pending"><span className="admin-attention-icon amber"><ShoppingBag size={16} /></span><span><strong>Orders awaiting confirmation</strong><small>Review and confirm incoming orders</small></span><b>{data.byStatus.pending || 0}</b></Link><Link className="admin-attention-row" to="/admin/products"><span className="admin-attention-icon red"><Package size={16} /></span><span><strong>Low stock colorways</strong><small>Check active inventory levels</small></span><b>{data.lowStock.length}</b></Link><Link className="admin-attention-row" to="/admin/reviews"><span className="admin-attention-icon gold"><Star size={16} /></span><span><strong>Pending reviews</strong><small>Approve or reject customer reviews</small></span><b>{data.pendingReviews}</b></Link></section>
        <section className="admin-panel"><div className="admin-panel-head"><div><span className="admin-eyebrow">FULFILLMENT</span><h2>Orders by status</h2></div><Link to="/admin/orders" className="admin-text-link">Manage <ArrowUpRight size={15} /></Link></div><ul className="admin-status-list">{STATUSES.map((status) => { const count = data.byStatus[status] || 0; return <li key={status}><span className={`admin-status-dot status-${status}`} /><span>{status}</span><div className="admin-status-track"><i style={{ width: `${(count / max) * 100}%` }} /></div><strong>{count}</strong></li>; })}</ul></section>
        <section className="admin-panel"><div className="admin-panel-head"><div><span className="admin-eyebrow">INVENTORY</span><h2>Low stock</h2></div><Link to="/admin/products" className="admin-text-link">Restock <ArrowUpRight size={15} /></Link></div>{data.lowStock.length ? <ul className="admin-compact-list">{data.lowStock.slice(0, 5).map((item) => <li key={`${item.productId}-${item.colorId}`}><Link to={`/admin/products/${item.productId}`}><span><strong>{item.name}</strong><small>{item.colorName}</small></span><b className={item.stockCount === 0 ? 'is-out' : ''}>{item.stockCount === 0 ? 'Out' : `${item.stockCount} left`}</b></Link></li>)}</ul> : <p className="admin-empty-inline">All active colorways have healthy stock.</p>}</section>
        <section className="admin-panel admin-recent-panel"><div className="admin-panel-head"><div><span className="admin-eyebrow">LATEST ACTIVITY</span><h2>Recent orders</h2></div><Link to="/admin/orders" className="admin-text-link">View all <ArrowUpRight size={15} /></Link></div>{data.recent.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Total</th></tr></thead><tbody>{data.recent.map((order) => <tr key={order.orderNumber}><td><Link to={`/admin/orders/${order.orderNumber}`}>{order.orderNumber}</Link></td><td>{order.email}</td><td><span className={`admin-status-badge status-${order.status}`}><i />{order.status}</span></td><td className="is-numeric">{money(order.total)}</td></tr>)}</tbody></table></div> : <p className="admin-empty-inline">No orders yet. Your first customer order will appear here.</p>}</section>
        <section className="admin-panel admin-products-panel"><div className="admin-panel-head"><div><span className="admin-eyebrow">CATALOG HEALTH</span><h2>Store setup</h2></div></div><div className="admin-setup-row"><span className="admin-attention-icon"><Users size={16} /></span><span><strong>Customers & users</strong><small>Manage roles and account status</small></span><Link to="/admin/users" aria-label="Manage customers and users"><ArrowUpRight size={17} /></Link></div><div className="admin-setup-row"><span className="admin-attention-icon"><Package size={16} /></span><span><strong>Flagship product</strong><small>{data.flagshipCount === 1 ? 'One active flagship is configured' : `Expected one active flagship; found ${data.flagshipCount}`}</small></span><Link to="/admin/products" aria-label="Manage products"><ArrowUpRight size={17} /></Link></div></section>
      </div>
    </>}
  </>;
}
