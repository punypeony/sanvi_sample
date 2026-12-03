import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAccount } from '../auth/account';
import StarInput from '../components/StarInput';
import StarDisplay from '../components/StarDisplay';

export default function ProductReviews({ product }) {
  const location = useLocation();
  const account = useAccount();
  const client = useQueryClient();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [rating, setRating] = useState(0);
  const [ratingError, setRatingError] = useState(false);
  const reviews = useQuery({
    queryKey: ['reviews', product.slug],
    queryFn: () => api(`/api/products/${encodeURIComponent(product.slug)}/reviews`),
  });

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== 'sanvi-review-prompt-refresh') return;
      void Promise.all([
        client.invalidateQueries({ queryKey: ['reviews', product.slug] }),
        client.invalidateQueries({ queryKey: ['product', product.slug] }),
        client.invalidateQueries({ queryKey: ['products'] }),
        client.invalidateQueries({ queryKey: ['catalog-cache'] }),
      ]);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client, product.slug]);

  async function onSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError('');
    if (!rating) { setRatingError(true); return; }
    setPending(true);
    try {
      await api(`/api/products/${encodeURIComponent(product.slug)}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating, text: data.get('text'), productId: product.id }),
      });
      form.reset(); setRating(0); setRatingError(false);
      setNotice('Your review is published. Thank you.');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['reviews', product.slug] }),
        client.invalidateQueries({ queryKey: ['review-prompt'] }),
        client.invalidateQueries({ queryKey: ['reviewable-products'] }),
        client.invalidateQueries({ queryKey: ['product', product.slug] }),
        client.invalidateQueries({ queryKey: ['products'] }),
        client.invalidateQueries({ queryKey: ['catalog-cache'] }),
      ]);
      try { localStorage.setItem('sanvi-review-prompt-refresh', `${Date.now()}`); } catch { /* optional */ }
    } catch (err) {
      setError(err.message || 'Your review could not be published. Try again.');
    } finally {
      setPending(false);
    }
  }

  const list = reviews.data?.reviews || [];
  const ownReview = reviews.data?.myReview;
  const currentRating = reviews.data?.rating ?? product.rating;
  const reviewCount = reviews.data?.reviewCount ?? product.reviewCount;

  return (
    <section id="reviews" className="product-section" aria-labelledby="reviews-title">
      <h2 id="reviews-title">Reviews</h2>
      <p>
        {product.placeholder
          ? 'Customer ratings are based on published reviews.'
          : `${Number(currentRating || 0).toFixed(1)} / 5 from ${(reviewCount || 0).toLocaleString('en-US')} reviews.`}
      </p>
      {reviews.isPending ? <p role="status">Loading reviews.</p> : null}
      {reviews.isError ? <p className="form-alert" role="alert">{reviews.error.message}</p> : null}
      {list.length === 0 && reviews.data ? <p>No published reviews yet.</p> : null}
      <ul className="product-reviews">
        {list.map((review) => (
          <li key={review.id}>
            <p>
              <StarDisplay value={review.rating} /> · {review.authorName}
              {review.verifiedPurchase ? <span className="verified-purchase">Verified purchase</span> : null}
              {review.placeholder ? <span className="review-legacy-label">Demo content</span> : review.legacy ? <span className="review-legacy-label">Legacy review · purchase not verified</span> : null}
            </p>
            {review.text ? <p>{review.text}</p> : null}
          </li>
        ))}
      </ul>
      {ownReview ? (
        <p className="route-note" role="status">
          You have reviewed this product. Your review is {ownReview.status === 'hidden' ? 'hidden from the public' : 'published'}
          {ownReview.verifiedPurchase ? ' · Verified purchase' : ''}.
        </p>
      ) : account.data ? (
        <form className="checkout-form" onSubmit={onSubmit}>
          <h3>Write a review</h3>
          <p>Only signed-in customers with a delivered order can publish one review per product.</p>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {notice ? <p role="status">{notice}</p> : null}
          <label>
            Rating
            <StarInput value={rating} onChange={(value) => { setRating(value); setRatingError(false); }} error={ratingError} />
          </label>
          <label>
            Review (optional)
            <textarea name="text" maxLength={2000} />
            <span className="review-field-hint">Up to 2,000 characters.</span>
          </label>
          <button type="submit" className="route-button" disabled={pending}>
            {pending ? 'Publishing…' : 'Publish review'}
          </button>
        </form>
      ) : (
        <p><Link to={{ pathname: location.pathname, search: '?auth=signin', hash: location.hash }} state={{ from: `${location.pathname}${location.search}${location.hash}` }}>Sign in to review this product</Link></p>
      )}
    </section>
  );
}
