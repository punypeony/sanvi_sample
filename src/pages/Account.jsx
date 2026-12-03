import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { SurfaceCard } from '../components/AuthCard';
import { useAccount, useSignOut } from '../auth/account';
import PageReady from './PageReady';

export default function Account() {
  const account = useAccount();
  const location = useLocation();
  const signOut = useSignOut();
  const client = useQueryClient();
  const user = account.data;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(location.state?.notice || '');
  const [pending, setPending] = useState(false);
  const [editingAddress, setEditingAddress] = useState(null);
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

  const orders = useQuery({
    queryKey: ['my-orders', user?.id],
    enabled: Boolean(user),
    queryFn: () => api('/api/account/orders'),
  });
  const reviewable = useQuery({
    queryKey: ['reviewable-products', user?.id],
    enabled: Boolean(user),
    queryFn: () => api('/api/account/reviewable-products'),
  });

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== 'sanvi-review-prompt-refresh' || !user?.id) return;
      void client.invalidateQueries({ queryKey: ['reviewable-products', user.id] });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client, user?.id]);

  if (!user) return <p className="sr-only">Loading</p>;

  async function saveProfile(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await save({
      name: data.get('name'),
      addresses: user.addresses,
    }, 'Profile saved.');
  }

  async function addAddress(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = {
      label: String(data.get('label') || ''),
      line1: String(data.get('line1') || ''),
      city: String(data.get('city') || ''),
      region: String(data.get('region') || ''),
      postal: String(data.get('postal') || ''),
      country: String(data.get('country') || ''),
    };
    const addresses = editingAddress == null
      ? [...user.addresses, next]
      : user.addresses.map((item, index) => index === editingAddress ? next : item);
    await save({ name: user.name, addresses }, editingAddress == null ? 'Address saved.' : 'Address updated.');
    setEditingAddress(null);
    event.currentTarget.reset();
  }

  async function removeAddress(index) {
    await save({
      name: user.name,
      addresses: user.addresses.filter((_, item) => item !== index),
    }, 'Address removed.');
  }

  async function save(body, message) {
    setError('');
    setPending(true);
    try {
      const next = await api('/api/account', { method: 'PATCH', body: JSON.stringify(body) });
      client.setQueryData(['account'], next);
      setNotice(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (data.get('next') !== data.get('confirm')) {
      setError('Those passwords do not match.');
      return;
    }
    setError('');
    setPending(true);
    try {
      await api('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({ current: data.get('current'), next: data.get('next') }),
      });
      form.reset();
      setNotice('Password changed.');
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page account-page">
      <header className="account-header">
        <div className="account-avatar" aria-hidden="true">{initials}</div>
        <div><p className="route-kicker">Account</p><h1>{user.name}</h1><p className="route-lead">{user.email}</p></div>
      </header>
      {error ? <p className="form-alert account-alert" role="alert">{error}</p> : null}
      {notice ? <p className="account-notice" role="status">{notice}</p> : null}
      <div className="account-layout">
        <aside className="account-sidebar">
          <nav aria-label="Account sections"><a href="#profile">Profile</a><a href="#addresses">Addresses</a><a href="#orders">Orders</a><a href="#password">Password</a></nav>
          <button type="button" className="button-secondary account-signout" onClick={signOut}>Sign out</button>
        </aside>
        <div className="account-content">
      <SurfaceCard id="profile" className="account-section" aria-labelledby="profile-title">
        <div className="account-section-heading"><h2 id="profile-title">Profile</h2></div>
        <form className="checkout-form auth-form" onSubmit={saveProfile}>
          <label>
            Name
            <input name="name" defaultValue={user.name} required />
          </label>
          <button type="submit" className="route-button" disabled={pending}>Save name</button>
        </form>
      </SurfaceCard>

      <SurfaceCard id="addresses" className="account-section" aria-labelledby="address-title">
        <div className="account-section-heading"><h2 id="address-title">Addresses</h2></div>
        {user.addresses.length === 0 ? <div className="account-empty"><p>No saved addresses yet.</p><p>Add an address to keep your delivery details together.</p><a className="button-secondary" href="#add-address">Add your first address</a></div> : null}
        <ul className="account-addresses">
          {user.addresses.map((item, index) => (
            <li className="saved-address-card" key={`${item.label}-${item.line1}`}>
              <div><h3>{item.label}</h3><p>{item.line1}, {item.city}, {item.region} {item.postal}, {item.country}</p></div>
              <div className="saved-address-actions">
                <button type="button" className="button-secondary" onClick={() => { setEditingAddress(index); document.getElementById('add-address')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }} disabled={pending}>Edit</button>
                <button type="button" className="button-secondary" onClick={() => removeAddress(index)} disabled={pending}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
        <div id="add-address" className="address-add-card"><h3>{editingAddress == null ? 'Add address' : 'Edit address'}</h3>
        <form key={editingAddress ?? 'new'} className="checkout-form auth-form" onSubmit={addAddress}>
          {[
            ['label', 'Label', 'Home'],
            ['line1', 'Address', ''],
            ['city', 'City', ''],
            ['region', 'Region', ''],
            ['postal', 'Postal code', ''],
            ['country', 'Country', 'United States'],
          ].map(([name, label, value]) => (
            <label key={name}>
              {label}
              <input name={name} defaultValue={editingAddress == null ? value : user.addresses[editingAddress]?.[name] || ''} required />
            </label>
          ))}
          <button type="submit" className="route-button" disabled={pending || user.addresses.length >= 5}>
            {editingAddress == null ? 'Add address' : 'Save address'}
          </button>
          {editingAddress != null ? <button type="button" className="button-secondary" onClick={() => setEditingAddress(null)}>Cancel edit</button> : null}
        </form>
        </div>
      </SurfaceCard>

      <SurfaceCard id="orders" className="account-section" aria-labelledby="orders-title">
        <div className="account-section-heading"><h2 id="orders-title">Orders</h2></div>
        {orders.isPending ? <div className="account-loading" role="status">Loading orders<span /></div> : null}
          {orders.isError ? <p className="form-alert" role="alert">Your orders could not be loaded. Try again.</p> : null}
        {orders.data && orders.data.orders.length === 0 ? <div className="account-empty"><p>No orders yet.</p><p>Your orders will appear here after checkout.</p><Link className="button-secondary" to="/shop">Browse the shop</Link></div> : null}
        <ul className="account-orders">
          {orders.data?.orders.map((item) => (
            <li key={item.orderNumber}><Link to={`/orders/${item.orderNumber}`}><span><strong>{item.orderNumber}</strong><span className={`status-badge status-${item.status}`}>{item.status}</span></span><span className="account-order-total">${item.total}</span></Link></li>
          ))}
        </ul>
        <div className="account-reviewable" aria-labelledby="account-reviews-title">
          <h3 id="account-reviews-title">Product reviews</h3>
          {reviewable.isPending ? <p role="status">Loading products from delivered orders.</p> : null}
          {reviewable.isError ? <p className="form-alert" role="alert">Your delivered-order review list could not be loaded. Try again.</p> : null}
          {reviewable.data?.products.length === 0 ? <p>Products from delivered orders will appear here.</p> : null}
          <ul className="account-orders">
            {reviewable.data?.products.map((product) => (
              <li key={product.id}>
                <div className="account-reviewable-row">
                  <span>{product.name}</span>
                  {product.reviewed
                    ? <span className="status-badge">Reviewed{product.reviewStatus === 'hidden' ? ' · Hidden' : ''}</span>
                    : <Link className="button-secondary" to={`/products/${product.slug}#reviews`}>Write a review</Link>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </SurfaceCard>

      <SurfaceCard id="password" className="account-section" aria-labelledby="password-title">
        <div className="account-section-heading"><h2 id="password-title">Password</h2></div>
        <form className="checkout-form auth-form" onSubmit={changePassword}>
          <label>
            Current password
            <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <label>
            New password
            <input name="next" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          <label>
            Confirm password
            <input name="confirm" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          <button type="submit" className="route-button" disabled={pending}>Change password</button>
        </form>
      </SurfaceCard>
        </div>
      </div>
      <PageReady title="Account â€” SANVI Audio" description="Your SANVI Audio profile, addresses, and orders." />
    </article>
  );
}
