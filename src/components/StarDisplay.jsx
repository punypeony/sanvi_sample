import { useId } from 'react';

export default function StarDisplay({ value, size = 18, label }) {
  const id = useId();
  const numeric = Number(value);
  const safe = Number.isFinite(numeric) ? Math.min(5, Math.max(0, numeric)) : null;
  const text = safe == null ? 'No rating' : `Rated ${Number.isInteger(safe) ? safe : safe.toFixed(1)} out of 5`;
  const rounded = safe == null ? 0 : Math.round(safe * 2) / 2;
  return <span className="star-display" style={{ '--star-size': `${size}px` }} aria-label={label || text}>
    {[1, 2, 3, 4, 5].map((n) => <span key={`${id}-${n}`} aria-hidden="true" className={rounded >= n ? 'star-full' : rounded >= n - 0.5 ? 'star-half' : 'star-empty'}>{rounded >= n || rounded >= n - 0.5 ? '★' : '☆'}</span>)}
  </span>;
}
