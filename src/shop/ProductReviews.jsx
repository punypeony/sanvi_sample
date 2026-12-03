import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAccount } from '../auth/account';
import StarInput from '../components/StarInput';
import StarDisplay from '../components/StarDisplay';

const messageFor = (error) => {
  if (!navigator.onLine) return 'You appear to be offline. Check your connection and try again.';
  return ({ 401: 'Please sign in to publish your review.', 403: 'Reviews come from verified buyers with a delivered order.', 409: 'You have already reviewed this product.', 422: error.message || 'Check your rating and review, then try again.', 429: 'You have submitted several reviews. Please wait before trying again.' })[error.status] || error.message || 'Your review could not be published. Try again.';
};

export default function ProductReviews({ product, sectionId = 'reviews' }) {
  const location = useLocation();
  const account = useAccount();
  const client = useQueryClient();
  const [sort, setSort] = useState('newest');
  const [ratingFilter, setRatingFilter] = useState(0);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [ratingError, setRatingError] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const reviews = useInfiniteQuery({
    queryKey: ['reviews', product.slug, sort, ratingFilter],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api(`/api/products/${encodeURIComponent(product.slug)}/reviews?sort=${sort}&page=${pageParam}${ratingFilter ? `&rating=${ratingFilter}` : ''}`),
    getNextPageParam: (last) => last.page < last.pages ? last.page + 1 : undefined,
  });
  useEffect(() => {
    const onStorage = (event) => { if (event.key === 'sanvi-review-prompt-refresh') void client.invalidateQueries({ queryKey: ['reviews', product.slug] }); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client, product.slug]);
  const summary = reviews.data?.pages[0];
  const list = reviews.data?.pages.flatMap((page) => page.reviews) || [];
  const hasReviews = (summary?.reviewCount || 0) > 0;

  async function onSubmit(event) {
    event.preventDefault();
    setError(''); setNotice('');
    if (!rating) { setRatingError(true); return; }
    setPending(true);
    try {
      await api(`/api/products/${encodeURIComponent(product.slug)}/reviews`, { method: 'POST', body: JSON.stringify({ rating, text, productId: product.id }) });
      setText(''); setRating(0); setNotice('Your review is published. Thank you.');
      await Promise.all([client.invalidateQueries({ queryKey: ['reviews', product.slug] }), client.invalidateQueries({ queryKey: ['products'] }), client.invalidateQueries({ queryKey: ['product', product.slug] }), client.invalidateQueries({ queryKey: ['reviewable-products'] })]);
      try { localStorage.setItem('sanvi-review-prompt-refresh', String(Date.now())); } catch { /* optional */ }
    } catch (err) { setError(messageFor(err)); }
    finally { setPending(false); }
  }

  return <section id={sectionId || undefined} className="customer-reviews product-section" aria-labelledby="customer-reviews-title">
    <header className="customer-reviews-heading"><p className="route-kicker">Your experience</p><h2 id="customer-reviews-title">Customer reviews</h2></header>
    {reviews.isPending ? <p role="status" aria-live="polite">Loading customer reviews…</p> : null}
    {reviews.isError ? <div role="alert"><p>Reviews could not be loaded.</p><button type="button" className="button-secondary" onClick={() => reviews.refetch()}>Try again</button></div> : null}
    {summary ? <div className="customer-reviews-grid">
      <aside className="customer-reviews-sidebar" aria-label="Review summary and submission">
        <div className="customer-review-summary">
          {hasReviews ? <><strong className="customer-review-average">{summary.rating.toFixed(1)}</strong><StarDisplay value={summary.rating} size={22} /><p>{summary.reviewCount} {summary.reviewCount === 1 ? 'review' : 'reviews'}</p>
            <div className="customer-review-breakdown" aria-label="Filter reviews by rating">{[5, 4, 3, 2, 1].map((stars) => {
              const count = summary.distribution?.[stars] || 0; const pct = summary.reviewCount ? count / summary.reviewCount * 100 : 0;
              return <button key={stars} type="button" aria-pressed={ratingFilter === stars} onClick={() => setRatingFilter(ratingFilter === stars ? 0 : stars)}><span>{stars} stars</span><span className="customer-rating-track"><span style={{ width: `${pct}%` }} /></span><span>{count}</span></button>;
            })}</div></> : <p className="customer-review-empty">No reviews yet. Be the first to review this product.</p>}
        </div>
        <div className="customer-review-write">
          {summary.myReview ? <div><h3>Your review</h3>{notice ? <p role="status" aria-live="polite">{notice}</p> : null}<StarDisplay value={summary.myReview.rating} /><p>{summary.myReview.text}</p><time dateTime={summary.myReview.createdAt}>{new Date(summary.myReview.createdAt).toLocaleDateString()}</time><p className="customer-review-state">You have already reviewed this product.</p></div>
            : summary.isAdmin ? <div><h3>Reviews</h3><p>Admins manage reviews in the moderation area.</p><Link to="/admin/reviews">Open review moderation</Link></div>
            : !account.data ? <div><h3>Write a review</h3><p>Reviews come from verified buyers.</p><Link className="route-button customer-review-signin" to={{ pathname: location.pathname, search: '?auth=signin', hash: '#reviews' }} state={{ from: `${location.pathname}${location.search}#reviews` }}>Sign in to review</Link></div>
            : !summary.canReview ? <div><h3>Write a review</h3><p>Reviews come from verified buyers with a delivered order.</p></div>
            : <form onSubmit={onSubmit}><h3>Write a review</h3><StarInput value={rating} onChange={(value) => { setRating(value); setRatingError(false); }} error={ratingError} />
              <label className="customer-review-text-label">Your review (optional)<textarea value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} rows={5} /></label><span className="customer-review-counter" aria-live="polite">{text.length} / 2,000</span>
              {error ? <p role="alert" aria-live="assertive">{error}</p> : null}{notice ? <p role="status" aria-live="polite">{notice}</p> : null}<button type="submit" className="route-button" disabled={pending}>{pending ? 'Publishing…' : 'Publish review'}</button>
            </form>}
        </div>
      </aside>
      <div className="customer-review-list" aria-label="Customer review list">
        <div className="customer-review-controls"><label>Sort by<select value={sort} onChange={(e) => setSort(e.target.value)}><option value="newest">Newest</option><option value="highest">Highest rating</option><option value="lowest">Lowest rating</option></select></label>{ratingFilter ? <button type="button" className="button-secondary" onClick={() => setRatingFilter(0)}>Clear {ratingFilter}-star filter</button> : null}</div>
        {list.length === 0 && !reviews.isPending && !reviews.isError && hasReviews ? <p>No reviews match this filter.</p> : null}
        {list.map((review) => <article className="customer-review-card" key={review.id}><div className="customer-review-card-head"><StarDisplay value={review.rating} /><strong>{review.authorName}</strong>{review.verifiedPurchase ? <span className="verified-purchase">Verified purchase</span> : null}<time dateTime={review.createdAt}>{new Date(review.createdAt).toLocaleDateString()}</time></div>{review.text ? <p className="customer-review-copy">{review.text}</p> : null}</article>)}
        {reviews.hasNextPage ? <button type="button" className="button-secondary customer-review-more" disabled={reviews.isFetchingNextPage} onClick={() => reviews.fetchNextPage()}>{reviews.isFetchingNextPage ? 'Loading…' : 'Load more'}</button> : null}
      </div>
    </div> : null}
  </section>;
}
