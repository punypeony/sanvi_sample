import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react';

const ProductReviews = lazy(() => import('../shop/ProductReviews'));

function LoadingReviews() {
  return <section className="customer-reviews customer-reviews-loading" aria-label="Customer reviews" aria-busy="true"><span className="route-kicker">Reviews</span><div className="reviews-loading-line" /><div className="reviews-loading-line short" /></section>;
}

class ReviewsChunkBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <section className="customer-reviews" role="alert"><h2>Reviews could not be loaded</h2><p>Reload the page to try again.</p><button type="button" className="button-secondary" onClick={() => window.location.reload()}>Reload page</button></section> : this.props.children; }
}

export default function DeferredProductReviews({ product }) {
  const region = useRef(null);
  const [near, setNear] = useState(() => typeof window !== 'undefined' && !('IntersectionObserver' in window));
  useEffect(() => {
    if (near || !region.current) return undefined;
    if (!('IntersectionObserver' in window)) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNear(true); observer.disconnect(); }
    }, { rootMargin: '900px 0px' });
    observer.observe(region.current);
    return () => observer.disconnect();
  }, [near]);
  return <div ref={region} id="reviews" className="deferred-reviews-anchor">
    {near ? <ReviewsChunkBoundary><Suspense fallback={<LoadingReviews />}><ProductReviews product={product} sectionId={null} /></Suspense></ReviewsChunkBoundary> : <LoadingReviews />}
  </div>;
}
