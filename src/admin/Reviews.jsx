import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import PageReady from '../pages/PageReady';
import { Banner, ErrorText } from './ui';

const PAGE_SIZE = 20;

export default function Reviews() {
  const client = useQueryClient();
  const [status, setStatus] = useState('published');
  const [productId, setProductId] = useState('');
  const [rating, setRating] = useState('');
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState('date');
  const [direction, setDirection] = useState('desc');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingId, setPendingId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmation, setConfirmation] = useState('');

  const products = useQuery({ queryKey: ['admin-products'], queryFn: async () => (await api('/api/admin/products')).products || [] });
  const params = new URLSearchParams({ status, page: String(page), limit: String(PAGE_SIZE), sort, direction });
  if (productId) params.set('productId', productId);
  if (rating) params.set('rating', rating);
  if (query.trim()) params.set('q', query.trim());
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const search = params.toString();
  const reviews = useQuery({ queryKey: ['admin-reviews', search], queryFn: () => api(`/api/admin/reviews?${search}`) });

  async function moderate(review, next) {
    setPendingId(review.id);
    setNotice('');
    setError('');
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(review.id)}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      setNotice(next === 'hidden' ? 'Review hidden. You can publish it again from Hidden.' : 'Review published.');
      await client.invalidateQueries({ queryKey: ['admin-reviews'] });
    } catch (err) {
      setError(err.message || 'That change did not save.');
    } finally {
      setPendingId('');
    }
  }

  async function removeReview(event) {
    event.preventDefault();
    if (!deleteTarget || confirmation !== deleteTarget.id) return;
    setPendingId(deleteTarget.id);
    setError('');
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(deleteTarget.id)}`, { method: 'DELETE', body: JSON.stringify({ confirmation }) });
      setNotice('Review permanently deleted and recorded in the audit log.');
      setDeleteTarget(null);
      setConfirmation('');
      await client.invalidateQueries({ queryKey: ['admin-reviews'] });
    } catch (err) {
      setError(err.message || 'The review could not be deleted.');
    } finally {
      setPendingId('');
    }
  }

  return (
    <>
      <PageReady title="Reviews — SANVI Admin" description="Manage published and hidden product reviews." />
      <h1>Reviews</h1>
      <p>Customer reviews publish immediately. Hide a review to remove it from the storefront; you can restore it later.</p>
      <div className="admin-actions" role="group" aria-label="Review visibility">
        {[['published', 'Published'], ['hidden', 'Hidden']].map(([value, label]) => (
          <button key={value} type="button" className={status === value ? '' : 'secondary'} aria-pressed={status === value} onClick={() => { setPage(1); setStatus(value); }}>{label}</button>
        ))}
      </div>
      <div className="admin-review-filters" aria-label="Filter reviews">
        <label>Product<select value={productId} onChange={(event) => { setPage(1); setProductId(event.target.value); }}><option value="">All products</option>{(products.data || []).map((product) => <option value={product.id} key={product.id}>{product.name}</option>)}</select></label>
        <label>Rating<select value={rating} onChange={(event) => { setPage(1); setRating(event.target.value); }}><option value="">All ratings</option>{[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} stars</option>)}</select></label>
        <label>Search<input value={query} maxLength={100} onChange={(event) => { setPage(1); setQuery(event.target.value); }} placeholder="Review or product name" /></label>
        <label>From<input type="date" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} /></label>
        <label>To<input type="date" value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} /></label>
        <label>Sort by<select value={sort} onChange={(event) => { setPage(1); setSort(event.target.value); }}><option value="date">Date</option><option value="rating">Rating</option></select></label>
        <label>Order<select value={direction} onChange={(event) => { setPage(1); setDirection(event.target.value); }}><option value="desc">Newest / highest</option><option value="asc">Oldest / lowest</option></select></label>
      </div>
      {notice ? <Banner>{notice}</Banner> : null}
      <ErrorText>{error || reviews.error?.message}</ErrorText>
      {reviews.isPending ? <p role="status">Loading reviews…</p> : null}
      {!reviews.isPending && reviews.data?.reviews.length === 0 ? <p>No reviews match these filters.</p> : null}
      <ul className="admin-list">
        {(reviews.data?.reviews || []).map((review) => (
          <li key={review.id} className="admin-card">
            <div className="admin-review-heading"><div><h2>{review.authorName}</h2><p className="admin-meta">{review.productName} · {review.rating} / 5 · {new Date(review.createdAt).toLocaleDateString()}</p></div><span className="admin-status-badge">{review.status}</span></div>
            {review.verifiedPurchase ? <p className="admin-meta">Verified purchase</p> : null}
            {review.placeholder ? <p className="admin-meta">Demo placeholder content</p> : review.legacy ? <p className="admin-meta">Legacy review · purchase not verified</p> : null}
            <p className="admin-review-copy">{review.text || <em>No written comment.</em>}</p>
            <p className="admin-meta">Review ID: <code>{review.id}</code></p>
            <div className="admin-actions">
              <button type="button" disabled={pendingId === review.id} onClick={() => moderate(review, review.status === 'published' ? 'hidden' : 'published')}>
                {pendingId === review.id ? 'Saving…' : review.status === 'published' ? 'Hide review' : 'Publish review'}
              </button>
              <button type="button" className="secondary" disabled={Boolean(pendingId)} onClick={() => { setDeleteTarget(review); setConfirmation(''); }}>Delete permanently…</button>
            </div>
          </li>
        ))}
      </ul>
      {reviews.data?.pages > 1 ? <nav className="admin-pagination" aria-label="Review pages"><button type="button" disabled={page <= 1 || reviews.isFetching} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {reviews.data.page} of {reviews.data.pages}</span><button type="button" disabled={page >= reviews.data.pages || reviews.isFetching} onClick={() => setPage((value) => value + 1)}>Next</button></nav> : null}
      {deleteTarget ? <div className="admin-confirm-backdrop"><section className="admin-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-review-title"><h2 id="delete-review-title">Delete review permanently?</h2><p>This cannot be undone. The action will be recorded in the audit log.</p><p>Type <code>{deleteTarget.id}</code> to confirm.</p><form onSubmit={removeReview}><label>Review ID<input autoFocus value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label><div className="admin-actions"><button type="submit" disabled={confirmation !== deleteTarget.id || Boolean(pendingId)}>{pendingId === deleteTarget.id ? 'Deleting…' : 'Delete review'}</button><button type="button" className="secondary" onClick={() => { setDeleteTarget(null); setConfirmation(''); }}>Cancel</button></div></form></section></div> : null}
    </>
  );
}
