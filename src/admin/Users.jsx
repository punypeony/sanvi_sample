import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import PageReady from '../pages/PageReady';
import { money } from './format';
import { Banner, ErrorText } from './ui';
import { AdminUserContext } from './context';

function passwordChecks(value) {
  return [
    ['12 characters', value.length >= 12],
  ];
}

function gmailIssue(raw) {
  const value = raw.trim().toLowerCase();
  const parts = value.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return 'Enter an email address in the format name@gmail.com.';
  if (parts[1] !== 'gmail.com') return 'Please use a Gmail address (name@gmail.com).';
  const local = parts[0].split('+')[0];
  if (local.length < 6) return 'The part before @ must be at least 6 characters.';
  if (local.length > 30) return 'The part before @ must be no more than 30 characters.';
  if (!/^[a-z0-9.]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return 'Enter a valid Gmail address.';
  return '';
}

function PasswordRules({ value }) {
  return <ul className="user-password-rules" aria-label="Password requirements">
    {passwordChecks(value).map(([label, ok]) => <li key={label} aria-live="polite" className={ok ? 'is-met' : ''}>{ok ? '✓' : '○'} {label}</li>)}
  </ul>;
}

function UserForm({ initial, onSave, onCancel, busy, error, isSelf = false }) {
  const [form, setForm] = useState(() => ({
    name: initial?.name || '', email: initial?.email || '', phone: initial?.phone || '',
    role: initial?.role || 'customer', isActive: initial?.isActive ?? true, password: '',
  }));
  const [emailError, setEmailError] = useState('');
  const changed = useMemo(() => Object.keys(form).some((key) => key !== 'password' && form[key] !== ({
    name: initial?.name || '', email: initial?.email || '', phone: initial?.phone || '',
    role: initial?.role || 'customer', isActive: initial?.isActive ?? true,
  })[key]) || Boolean(form.password), [form, initial]);

  useEffect(() => {
    if (!changed) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  function cancel() {
    if (changed && !window.confirm('Discard your unsaved changes?')) return;
    onCancel();
  }

  return <form className="admin-form" onSubmit={(event) => {
    event.preventDefault();
    const normalizedEmail = form.email.trim().toLowerCase();
    const emailChanged = !initial || normalizedEmail !== initial.email.toLowerCase();
    const issue = emailChanged ? gmailIssue(normalizedEmail) : '';
    setEmailError(issue);
    if (issue) { event.currentTarget.elements.email.focus(); return; }
    onSave({ ...form, email: normalizedEmail });
  }}>
    <label>Name<input required maxLength={120} autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
    <label>Email <span className="admin-meta">{initial ? 'New email must be Gmail' : 'Gmail only'}</span><input name="email" required type="email" maxLength={254} autoComplete="email" aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'user-email-error' : undefined} value={form.email} onBlur={(event) => { const value = event.target.value.trim().toLowerCase(); const changed = !initial || value !== initial.email.toLowerCase(); setForm({ ...form, email: value }); setEmailError(value && changed ? gmailIssue(value) : ''); }} onChange={(event) => { setForm({ ...form, email: event.target.value }); if (emailError) setEmailError(''); }} />{emailError && <span id="user-email-error" className="admin-error" role="alert">{emailError}</span>}</label>
    <label>Phone<input type="tel" maxLength={24} autoComplete="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
    <label>Role<select disabled={isSelf} value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}><option value="customer">Customer</option><option value="admin">Admin</option></select></label>
    {initial && <label className="admin-check"><input type="checkbox" disabled={isSelf} checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> Account active</label>}
    {isSelf && <p className="admin-meta">Your own role and account status cannot be changed here.</p>}
    {!initial && <>
      <label>Password<input type="password" minLength={12} maxLength={200} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
      <PasswordRules value={form.password} />
      <p className="admin-meta">Or leave blank and choose “Generate password” below. Generated passwords are shown once.</p>
    </>}
    <ErrorText>{error}</ErrorText>
    <div className="admin-actions">
      <button type="submit" disabled={busy || (!initial && !form.password)}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Create user'}</button>
      {!initial && <button type="button" className="secondary" disabled={busy} onClick={() => onSave({ ...form, generate: true })}>Generate password</button>}
      <button type="button" className="secondary" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

function SecretDialog({ secret, onClose }) {
  const ref = useRef(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (secret) ref.current?.showModal();
    else if (ref.current?.open) ref.current.close();
  }, [secret]);
  return <dialog className="admin-dialog" ref={ref} onClose={onClose}>
    <h2>Save this password now</h2>
    <p>This password is shown once. It cannot be retrieved later.</p>
    <code className="generated-password">{secret}</code>
    <div className="admin-actions">
      <button type="button" onClick={async () => { await navigator.clipboard?.writeText(secret || ''); setCopied(true); }}>{copied ? 'Copied' : 'Copy password'}</button>
      <button type="button" className="secondary" onClick={() => ref.current?.close()}>Done</button>
    </div>
  </dialog>;
}

function DeleteDialog({ user, onDelete, busy, onClose }) {
  const ref = useRef(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (user) ref.current?.showModal();
    else if (ref.current?.open) ref.current.close();
  }, [user]);
  return <dialog className="admin-dialog" ref={ref} onClose={onClose}>
    <h2>Delete {user?.name}?</h2>
    <p>Users with orders are anonymized so order records remain intact. Users without orders are permanently removed. Sessions and saved carts are cleared.</p>
    <form onSubmit={(event) => { event.preventDefault(); onDelete(typed); }}>
      <label>Type this email to confirm: <strong>{user?.email}</strong><input autoFocus type="email" value={typed} onChange={(event) => setTyped(event.target.value)} /></label>
      <div className="admin-actions">
        <button className="danger" type="submit" disabled={busy || typed.trim().toLowerCase() !== user?.email}>{busy ? 'Deleting…' : 'Confirm delete'}</button>
        <button type="button" className="secondary" onClick={() => ref.current?.close()}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export default function Users({ id }) {
  const currentUser = useContext(AdminUserContext);
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [listing, setListing] = useState(null);
  const [detail, setDetail] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [loadedListKey, setLoadedListKey] = useState('');
  const [failedListKey, setFailedListKey] = useState('');
  const [detailError, setDetailError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [secret, setSecret] = useState('');
  const [createdUserId, setCreatedUserId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [draftQuery, setDraftQuery] = useState(search.get('q') || '');
  const status = search.get('status') || 'active';
  const role = search.get('role') || '';
  const sort = search.get('sort') || 'createdAt';
  const direction = search.get('direction') || 'desc';
  const page = Number(search.get('page') || 1);
  const pageSize = Number(search.get('pageSize') || 10);
  const isForm = id === 'new';
  const listSearch = search.toString();
  const usersListPath = `/admin/users${listSearch ? `?${listSearch}` : ''}`;
  const requestKey = `${listSearch}#${refresh}`;
  const loading = loadedListKey !== requestKey && failedListKey !== requestKey;
  const detailLoading = Boolean(id && !isForm && detail?.user?.id !== id && !detailError);

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams(listSearch);
    for (const [key, value] of [['status', 'active'], ['sort', 'createdAt'], ['direction', 'desc'], ['page', '1'], ['pageSize', '10']]) {
      if (!params.has(key)) params.set(key, value);
    }
    if (!params.get('q')) params.delete('q');
    api(`/api/admin/users?${params.toString()}`)
      .then((data) => { if (live) { setListing(data); setLoadedListKey(requestKey); setFailedListKey(''); setError(''); } })
      .catch((err) => { if (live) { setError(err.message); setFailedListKey(requestKey); } });
    return () => { live = false; };
  }, [listSearch, refresh, requestKey]);

  useEffect(() => {
    if (!id || isForm) return undefined;
    let live = true;
    api(`/api/admin/users/${id}`)
      .then((data) => { if (live) { setDetail(data); setDetailError(''); setError(''); } })
      .catch((err) => { if (live) { setDetailError(err.message); setError(err.message); } });
    return () => { live = false; };
  }, [id, isForm, notice, refresh]);

  function updateQuery(values) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(values)) {
      if (value === '' || value == null) next.delete(key); else next.set(key, String(value));
    }
    setSearch(next);
  }

  async function save(form) {
    setBusy(true); setError(''); setNotice('');
    try {
      if (isForm) {
        const body = { name: form.name, email: form.email, phone: form.phone, role: form.role, generate: Boolean(form.generate) };
        if (form.password && !form.generate) body.password = form.password;
        const result = await api('/api/admin/users', { method: 'POST', body: JSON.stringify(body) });
        setSecret(result.generatedPassword || '');
        setCreatedUserId(result.generatedPassword ? result.user.id : '');
        setNotice('User created.');
        setRefresh((value) => value + 1);
        if (!result.generatedPassword) navigate(`/admin/users/${result.user.id}${listSearch ? `?${listSearch}` : ''}`);
      } else {
        await api(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({
          name: form.name, email: form.email, phone: form.phone, role: form.role,
          isActive: form.isActive, expectedUpdatedAt: detail.user.updatedAt,
        }) });
        setNotice('User updated.');
        setRefresh((value) => value + 1);
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function resetPassword() {
    setBusy(true); setError('');
    try {
      const result = await api(`/api/admin/users/${id}/password`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt: detail.user.updatedAt }) });
      setSecret(result.generatedPassword); setNotice('Password reset. Existing sessions have been signed out.'); setRefresh((value) => value + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function removeUser(email) {
    setBusy(true); setError('');
    try {
      const result = await api(`/api/admin/users/${id}`, { method: 'DELETE', body: JSON.stringify({ email, expectedUpdatedAt: detail.user.updatedAt }) });
      setDeleteTarget(null);
      setNotice(result.anonymized ? 'User anonymized. Order history was retained.' : 'User deleted.');
      const params = new URLSearchParams(listSearch);
      params.set('page', String(Math.max(1, page - (listing?.users.length === 1 && page > 1 ? 1 : 0))));
      navigate(`/admin/users?${params.toString()}`, { replace: true });
      setRefresh((value) => value + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const title = id ? (isForm ? 'Create user' : 'User details') : 'Users';
  return <>
    <PageReady title={`${title} — SANVI Admin`} description="Manage SANVI accounts, roles, and access." />
    <div className="users-heading"><div><h1>Users</h1><p className="admin-lead">Manage customer and admin accounts.</p></div><Link className="admin-button" to={`/admin/users/new${listSearch ? `?${listSearch}` : ''}`}>Create user</Link></div>
    <Banner>{notice}</Banner><ErrorText>{error}</ErrorText>
    {!id && <>
      <form className="admin-filters users-filters" onSubmit={(event) => { event.preventDefault(); updateQuery({ q: draftQuery.trim(), page: 1 }); }}>
        <label>Search name or email<input value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} maxLength={100} /></label>
        <label>Role<select value={role} onChange={(event) => updateQuery({ role: event.target.value, page: 1 })}><option value="">All roles</option><option value="customer">Customer</option><option value="admin">Admin</option></select></label>
        <label>Status<select value={status} onChange={(event) => updateQuery({ status: event.target.value, page: 1 })}><option value="active">Active</option><option value="deactivated">Deactivated</option><option value="deleted">Deleted</option></select></label>
        <label>Sort by<select value={sort} onChange={(event) => updateQuery({ sort: event.target.value, page: 1 })}><option value="createdAt">Created date</option><option value="name">Name</option><option value="lastOrder">Last order</option></select></label>
        <label>Order<select value={direction} onChange={(event) => updateQuery({ direction: event.target.value, page: 1 })}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></label>
        <label>Page size<select value={pageSize} onChange={(event) => updateQuery({ pageSize: event.target.value, page: 1 })}><option value="10">10</option><option value="25">25</option><option value="50">50</option></select></label>
        <button type="submit">Search</button>
      </form>
      {error && <button type="button" className="secondary" onClick={() => setRefresh((value) => value + 1)}>Retry</button>}
      {loading ? <div className="users-skeleton" aria-label="Loading users"><span /><span /><span /></div> : listing?.users.length ? <>
        <div className="users-table-wrap"><table className="users-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Orders</th><th>Created</th><th>Last order</th></tr></thead>
          <tbody>{listing.users.map((user) => <tr key={user.id}>
            <td data-label="Name"><Link to={`/admin/users/${user.id}${listSearch ? `?${listSearch}` : ''}`}>{user.name}</Link></td><td data-label="Email">{user.email}</td><td data-label="Role">{user.role}</td>
            <td data-label="Status">{user.deletedAt ? 'Deleted' : user.isActive ? 'Active' : 'Deactivated'}</td><td data-label="Orders">{user.orderCount}</td>
            <td data-label="Created">{new Date(user.createdAt).toLocaleDateString()}</td><td data-label="Last order">{user.lastOrderAt ? new Date(user.lastOrderAt).toLocaleDateString() : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="users-pagination"><span>Page {listing.page} of {listing.pages} · {listing.total} users</span><div className="admin-actions"><button type="button" className="secondary" disabled={page <= 1} onClick={() => updateQuery({ page: page - 1 })}>Previous</button><button type="button" className="secondary" disabled={page >= listing.pages} onClick={() => updateQuery({ page: page + 1 })}>Next</button></div></div>
      </> : <p className="admin-card">No users match.</p>}
    </>}
    {id === 'new' && <section className="admin-card users-detail"><h2>Create account</h2><UserForm onSave={save} onCancel={() => navigate(usersListPath)} busy={busy} error={error} /></section>}
    {id && !isForm && detailLoading && <div className="users-skeleton" aria-label="Loading user"><span /><span /><span /></div>}
    {id && !isForm && error && <button type="button" className="secondary" onClick={() => setRefresh((value) => value + 1)}>Retry</button>}
    {id && !isForm && detail && <section className="users-detail">
      <div className="users-detail-heading"><div><h2>{detail.user.name}</h2><p>{detail.user.email}</p></div><Link className="admin-button secondary" to={usersListPath}>Back to users</Link></div>
      <div className="users-detail-grid">
        <article className="admin-card"><h3>Profile</h3><p>Phone: {detail.user.phone || 'Not provided'}</p><p>Role: {detail.user.role}</p><p>Status: {detail.user.deletedAt ? 'Deleted' : detail.user.isActive ? 'Active' : 'Deactivated'}</p><p>Created: {new Date(detail.user.createdAt).toLocaleString()}</p><p>Last sign-in: {detail.user.lastSignInAt ? new Date(detail.user.lastSignInAt).toLocaleString() : 'Not recorded'}</p><h4>Saved addresses</h4>{detail.user.addresses?.length ? detail.user.addresses.map((address) => <p key={`${address.label}-${address.line1}`}>{address.label}: {address.line1}, {address.city}, {address.region} {address.postal}, {address.country}</p>) : <p>No saved addresses.</p>}</article>
        <article className="admin-card"><h3>Edit account</h3>{detail.user.deletedAt ? <p>This account is deleted and cannot be edited.</p> : <UserForm key={`${detail.user.id}-${detail.user.updatedAt}`} initial={detail.user} onSave={save} onCancel={() => navigate(usersListPath)} busy={busy} error={error} isSelf={detail.user.id === currentUser?.id} />}
          {!detail.user.deletedAt && <div className="admin-actions users-danger-actions"><button type="button" className="secondary" disabled={busy} onClick={resetPassword}>{busy ? 'Working…' : 'Reset password'}</button>{detail.user.id !== currentUser?.id && <button type="button" className="danger" disabled={busy} onClick={() => setDeleteTarget(detail.user)}>Delete user</button>}</div>}
        </article>
      </div>
      <div className="users-detail-grid">
        <article className="admin-card"><h3>Orders ({detail.orders.length})</h3><ul className="admin-list">{detail.orders.map((order) => <li key={order.orderNumber}><Link to={`/admin/orders/${order.orderNumber}`}>{order.orderNumber}</Link><span className="admin-meta"> {order.status} · {money(order.total)} · {new Date(order.createdAt).toLocaleDateString()}</span></li>)}{!detail.orders.length && <li>No orders for this user.</li>}</ul></article>
        <article className="admin-card"><h3>Reviews ({detail.reviews.length})</h3><ul className="admin-list">{detail.reviews.map((review) => <li key={review.id}><Link to="/admin/reviews">{review.productId} · {review.rating}/5</Link><span className="admin-meta"> {review.status}</span></li>)}{!detail.reviews.length && <li>No reviews for this user.</li>}</ul></article>
      </div>
      <article className="admin-card"><h3>Audit history</h3><ul className="admin-list">{detail.audit.map((entry) => <li key={entry.id}><strong>{entry.action}</strong><p className="admin-meta">{entry.actor} · {new Date(entry.createdAt).toLocaleString()}<br />{entry.before && `Before: ${entry.before}`}<br />{entry.after && `After: ${entry.after}`}</p></li>)}{!detail.audit.length && <li>No audit entries for this user.</li>}</ul></article>
    </section>}
    <SecretDialog secret={secret} onClose={() => { setSecret(''); if (createdUserId) { navigate(`/admin/users/${createdUserId}${listSearch ? `?${listSearch}` : ''}`); setCreatedUserId(''); } }} />
    <DeleteDialog key={deleteTarget?.id || 'closed'} user={deleteTarget} busy={busy} onClose={() => setDeleteTarget(null)} onDelete={removeUser} />
  </>;
}
