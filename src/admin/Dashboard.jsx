import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import PageReady from '../pages/PageReady';
import { money } from './format';
import { ErrorText } from './ui';

const PERIODS = [7, 30, 90];
const PIPELINE = ['pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
const labels = { booked: 'Booked', toCollect: 'To collect', collected: 'Collected', orders: 'Orders' };
const SESSION_EXPIRED = 'Your admin session expired. Sign in again to continue.';
const definitions = {
  booked: 'Order value from orders placed in this period, excluding cancelled orders.',
  toCollect: 'Value of this period’s orders currently shipped or delivered and still unpaid.',
  collected: 'Cash marked as collected during this period.',
  orders: 'Orders placed during this period, including cancelled orders.',
};
const statusNames = { pending: 'Pending', confirmed: 'Confirmed', packed: 'Packed', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function dateLabel(value) {
  return dayFormat.format(new Date(`${value}T00:00:00Z`));
}

function age(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function comparison(current, previous, format, days) {
  const delta = current - previous;
  const value = delta === 0 ? 'No change' : `${delta > 0 ? '+' : '−'}${format(Math.abs(delta))}`;
  return `${value} vs previous ${days} days`;
}

function Kpi({ name, value, previous, days, definition, currency = false }) {
  const format = currency ? money : (number) => number.toLocaleString();
  return <article className="admin-kpi" aria-label={`${name}: ${format(value)}. ${definition}`} title={definition}><span className="admin-kpi-label">{name}</span><strong>{format(value)}</strong><small>{comparison(value, previous, format, days)}</small></article>;
}

function OrderChart({ series, days }) {
  const [active, setActive] = useState(series.length - 1);
  const maxValue = Math.max(1, ...series.map((point) => point.total));
  const rawStep = maxValue / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalizedStep = rawStep / magnitude;
  const tickStep = (normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10) * magnitude;
  const tickCount = Math.max(1, Math.ceil(maxValue / tickStep));
  const axisMax = tickCount * tickStep;
  const yTicks = Array.from({ length: tickCount + 1 }, (_, index) => index * tickStep);
  const xStart = 82;
  const xEnd = 884;
  const yTop = 18;
  const yBottom = 218;
  const coords = series.map((point, index) => ({
    x: xStart + (series.length <= 1 ? 0 : index * ((xEnd - xStart) / (series.length - 1))),
    y: yBottom - (point.total / axisMax) * (yBottom - yTop),
  }));
  const path = coords.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  const labelIndices = [...new Set([0, Math.round((series.length - 1) / 4), Math.round((series.length - 1) / 2), Math.round(((series.length - 1) * 3) / 4), series.length - 1])];
  const selected = series[Math.min(active, series.length - 1)];
  return <div className="admin-series-wrap">
    <svg className="admin-series" viewBox="0 0 920 272" role="group" aria-label={`Daily order totals for the last ${days} days`} onKeyDown={(event) => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
      if (event.key === 'ArrowRight') { event.preventDefault(); setActive((index) => Math.min(series.length - 1, index + 1)); }
      if (event.key === 'Home') { event.preventDefault(); setActive(0); }
      if (event.key === 'End') { event.preventDefault(); setActive(series.length - 1); }
    }} tabIndex="0">
      <title>Daily order count and booked value</title>
      <desc>Every day is shown, including days with no orders. Focus the chart and use the arrow keys to inspect each day.</desc>
      {yTicks.map((value) => {
        const y = yBottom - (value / axisMax) * (yBottom - yTop);
        return <g key={value}><line x1={xStart} x2={xEnd} y1={y} y2={y} className="admin-series-grid" /><text x={xStart - 12} y={y + 4} textAnchor="end" className="admin-series-axis-label">{money(value)}</text></g>;
      })}
      {labelIndices.map((index) => <text key={index} x={coords[index].x} y="252" textAnchor={index === 0 ? 'start' : index === series.length - 1 ? 'end' : 'middle'} className="admin-series-axis-label">{dateLabel(series[index].date)}</text>)}
      <path d={path} className="admin-series-line" />
      {coords.map((point, index) => <circle key={series[index].date} cx={point.x} cy={point.y} r={index === active ? 5 : 2.5} className={index === active ? 'admin-series-point is-active' : 'admin-series-point'} aria-hidden="true" onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} />)}
      <rect x={xStart} y={yTop} width={xEnd - xStart} height={yBottom - yTop} fill="transparent" pointerEvents="all" onMouseMove={(event) => {
        const rect = event.currentTarget.ownerSVGElement.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * 920;
        setActive(Math.max(0, Math.min(series.length - 1, Math.round(((x - xStart) / (xEnd - xStart)) * (series.length - 1)))));
      }} />
    </svg>
    <p className="admin-series-tooltip" aria-live="polite"><strong>{dateLabel(selected.date)}</strong><span>{selected.orderCount} {selected.orderCount === 1 ? 'order' : 'orders'}</span><span>Booked {money(selected.total)}</span></p>
    <details className="admin-series-table"><summary>View daily data</summary><div className="admin-table-wrap"><table className="admin-table"><caption className="sr-only">Daily order count and booked value for the selected period</caption><thead><tr><th>Date</th><th>Orders</th><th>Booked</th></tr></thead><tbody>{series.map((point) => <tr key={point.date}><td>{dateLabel(point.date)}</td><td>{point.orderCount}</td><td>{money(point.total)}</td></tr>)}</tbody></table></div></details>
  </div>;
}

function ToDo({ data, sectionErrors, onAction, pendingKey, errors, onClearError, lastOrderAt, onRetry }) {
  const rows = useMemo(() => [
    ...(data.orders || []).map((item) => ({ ...item, type: 'order', key: `order:${item.orderNumber}` })),
    ...(data.reviews || []).map((item) => ({ ...item, type: 'review', key: `review:${item.id}` })),
    ...(data.lowStock || []).map((item) => ({ ...item, type: 'stock', key: `stock:${item.productId}:${item.colorId}` })),
  ].slice(0, 5), [data]);
  return <section className="admin-todo" aria-labelledby="todo-title">
    <header className="admin-section-heading"><h2 id="todo-title">To do</h2><Link to="/admin/orders" className="admin-text-link">View all</Link></header>
    {sectionErrors.orders ? <p className="admin-section-inline-error" role="alert">Orders could not load. <button type="button" onClick={onRetry}>Retry</button></p> : null}
    {sectionErrors.reviews ? <p className="admin-section-inline-error" role="alert">Reviews could not load. <button type="button" onClick={onRetry}>Retry</button></p> : null}
    {sectionErrors.stock ? <p className="admin-section-inline-error" role="alert">Stock could not load. <button type="button" onClick={onRetry}>Retry</button></p> : null}
    {rows.length ? <ul className="admin-todo-list">{rows.map((item) => <li className="admin-todo-row" key={item.key}>
      <div className="admin-todo-copy">
    {item.type === 'order' ? <><Link to={`/admin/orders/${item.orderNumber}`} className="admin-todo-title">{item.orderNumber}</Link><p>{item.customer} · {money(item.total)} · {age(item.createdAt)}</p></> : null}
        {item.type === 'review' ? <><strong className="admin-todo-title">{item.author}</strong><p>{item.productName} · {item.rating} stars · {age(item.createdAt)}</p><p className="admin-review-excerpt">“{item.excerpt}{item.excerpt.length >= 120 ? '…' : ''}”</p></> : null}
        {item.type === 'stock' ? <><strong className="admin-todo-title">{item.name} · {item.colorName}</strong><p>{item.stockCount === 0 ? 'Out of stock' : `${item.stockCount} left`}</p></> : null}
      </div>
      <div className="admin-todo-actions">
        {item.type === 'order' ? <button type="button" className="admin-inline-action" disabled={pendingKey.startsWith(`${item.key}:`)} aria-busy={pendingKey === `${item.key}:confirm`} onClick={() => onAction(item, 'confirm')}>{pendingKey === `${item.key}:confirm` ? 'Confirming…' : 'Confirm'}</button> : null}
        {item.type === 'review' ? <><button type="button" className="admin-inline-action" disabled={pendingKey.startsWith(`${item.key}:`)} aria-busy={pendingKey === `${item.key}:approved`} onClick={() => onAction(item, 'approved')}>{pendingKey === `${item.key}:approved` ? 'Approving…' : 'Approve'}</button><button type="button" className="admin-inline-action is-secondary" disabled={pendingKey.startsWith(`${item.key}:`)} aria-busy={pendingKey === `${item.key}:rejected`} onClick={() => onAction(item, 'rejected')}>{pendingKey === `${item.key}:rejected` ? 'Rejecting…' : 'Reject'}</button></> : null}
        {item.type === 'stock' ? <Link className="admin-inline-action" to={`/admin/products/${item.productId}`}>Restock</Link> : null}
      </div>
      {errors[item.key] ? <p className="admin-inline-error" role="alert">{errors[item.key]} <button type="button" onClick={() => onClearError(item.key)}>Dismiss</button></p> : null}
    </li>)}</ul> : !Object.values(sectionErrors).some(Boolean) ? <div className="admin-todo-empty"><strong>Nothing needs you right now</strong><p>{lastOrderAt ? `Last order ${age(lastOrderAt)}.` : 'No orders have come in yet.'}</p></div> : null}
  </section>;
}

function RecentOrders({ orders, failed, onRetry }) {
  return <section className="admin-recent" aria-labelledby="recent-title">
    <header className="admin-section-heading"><h2 id="recent-title">Recent orders</h2><Link to="/admin/orders" className="admin-text-link">All orders</Link></header>
    {failed ? <p className="admin-section-inline-error" role="alert">Recent orders could not load. <button type="button" onClick={onRetry}>Retry</button></p> : orders.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Total</th><th>Age</th></tr></thead><tbody>{orders.map((order) => <tr key={order.orderNumber}><td data-label="Order"><Link to={`/admin/orders/${order.orderNumber}`}>{order.orderNumber}</Link></td><td data-label="Customer">{order.customer}</td><td data-label="Status"><span className={`admin-status-badge status-${order.status}`}>{statusNames[order.status]}</span></td><td data-label="Total" className="is-numeric">{money(order.total)}</td><td data-label="Age">{age(order.createdAt)}</td></tr>)}</tbody></table></div> : <p className="admin-inline-empty">No orders yet.</p>}
  </section>;
}

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);
  const [refresh, setRefresh] = useState(0);
  const [pendingKey, setPendingKey] = useState('');
  const [actionErrors, setActionErrors] = useState({});
  const [toast, setToast] = useState('');

  useEffect(() => {
    let live = true;
    api(`/api/admin/dashboard?days=${days}`).then((next) => { if (live) { setData(next); setError(''); } }).catch((err) => {
      if (!live) return;
      if (err.status === 401) { setData(null); setError(SESSION_EXPIRED); }
      else if (!err.status) setError('Dashboard is offline. Check your connection and retry.');
      else setError(err.message || 'Dashboard data could not load. Retry.');
    });
    return () => { live = false; };
  }, [days, refresh]);

  async function act(item, nextStatus) {
    const key = item.type === 'order' ? `${item.key}:confirm` : `${item.key}:${nextStatus}`;
    setPendingKey(key);
    setToast('');
    setActionErrors((current) => ({ ...current, [item.key]: '' }));
    try {
      if (item.type === 'order') {
        await api(`/api/admin/orders/${item.orderNumber}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) });
        setData((current) => current && ({
          ...current,
          toDo: { ...current.toDo, orders: current.toDo.orders.filter((order) => order.orderNumber !== item.orderNumber) },
          byStatus: { ...current.byStatus, pending: Math.max(0, current.byStatus.pending - 1), confirmed: current.byStatus.confirmed + 1 },
        }));
        setToast(`Order ${item.orderNumber} confirmed.`);
      } else {
        await api(`/api/admin/reviews/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
        setData((current) => current && ({ ...current, toDo: { ...current.toDo, reviews: current.toDo.reviews.filter((review) => review.id !== item.id) } }));
        setToast(nextStatus === 'approved' ? 'Review approved.' : 'Review rejected.');
      }
    } catch (err) {
      setActionErrors((current) => ({ ...current, [item.key]: err.message }));
      setToast('That change did not save. The item is still in your list.');
    } finally {
      setPendingKey('');
    }
  }

  const kpis = data?.kpis;
  return <>
    <PageReady title="Overview — SANVI Admin" description="Daily orders and store work queue." />
    {error && !data ? <div className="admin-section-error"><ErrorText>{error}</ErrorText>{error === SESSION_EXPIRED ? <Link className="admin-inline-action" to="/?auth=signin" state={{ from: '/admin' }}>Sign in</Link> : <button className="admin-quiet" type="button" onClick={() => { setError(''); setRefresh((value) => value + 1); }}>Retry dashboard</button>}</div> : null}
    {!data && !error ? <div className="admin-dashboard-loading" aria-label="Loading dashboard"><div className="admin-kpis">{[1, 2, 3, 4].map((item) => <div className="admin-skeleton admin-kpi-skeleton" key={item} />)}</div><div className="admin-dashboard-main"><div className="admin-todo-skeleton" /><div className="admin-recent-skeleton" /></div><div className="admin-chart-skeleton" /></div> : null}
    {data ? <div className="admin-dashboard">
      {error ? <div className="admin-section-error"><ErrorText>{error}</ErrorText>{error === SESSION_EXPIRED ? <Link className="admin-inline-action" to="/?auth=signin" state={{ from: '/admin' }}>Sign in</Link> : <button className="admin-quiet" type="button" onClick={() => { setError(''); setRefresh((value) => value + 1); }}>Retry dashboard</button>}</div> : null}
      {data.errors.activity ? <section className="admin-dashboard-section-error" role="alert"><h2>Store performance is unavailable</h2><p>The order data could not load.</p><button className="admin-quiet" type="button" onClick={() => setRefresh((value) => value + 1)}>Retry</button></section> : <section className="admin-kpis" aria-label="Store performance, compared with the previous equal period">
        {Object.entries(labels).map(([key, label]) => <Kpi key={key} name={label} value={kpis[key].current} previous={kpis[key].previous} days={days} definition={definitions[key]} currency={key !== 'orders'} />)}
      </section>}
      {toast ? <p className="admin-toast" role="status">{toast}</p> : null}
      <div className="admin-dashboard-main">
        <ToDo data={data.toDo} sectionErrors={data.errors.toDo} onAction={act} pendingKey={pendingKey} errors={actionErrors} onClearError={(key) => setActionErrors((current) => ({ ...current, [key]: '' }))} lastOrderAt={data.lastOrderAt} onRetry={() => setRefresh((value) => value + 1)} />
        <RecentOrders orders={data.recentOrders} failed={data.errors.recentOrders} onRetry={() => setRefresh((value) => value + 1)} />
      </div>
      {data.errors.activity ? null : <section className="admin-activity" aria-labelledby="activity-title">
        <header className="admin-section-heading"><div><h2 id="activity-title">Order activity</h2><p>Daily orders and booked value. Cancelled orders are excluded from value.</p></div><div className="admin-period-switch" role="group" aria-label="Chart date range">{PERIODS.map((period) => <button key={period} type="button" aria-pressed={days === period} onClick={() => setDays(period)}>{period} days</button>)}</div></header>
        <OrderChart series={data.series} days={days} />
      </section>}
      {data.errors.pipeline ? <section className="admin-dashboard-section-error" role="alert"><h2>Order pipeline is unavailable</h2><button className="admin-quiet" type="button" onClick={() => setRefresh((value) => value + 1)}>Retry</button></section> : <section className="admin-pipeline" aria-labelledby="pipeline-title"><header className="admin-section-heading"><h2 id="pipeline-title">Order pipeline</h2></header><nav className="admin-pipeline-strip" aria-label="Filter orders by status">{PIPELINE.map((status) => <Link key={status} to={`/admin/orders?status=${status}`} className={`admin-pipeline-step status-${status}`}><span>{statusNames[status]}</span><strong>{data.byStatus[status] || 0}</strong></Link>)}</nav></section>}
    </div> : null}
  </>;
}
