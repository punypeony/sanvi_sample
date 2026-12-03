import { useState } from 'react';

export default function StarInput({ value = 0, onChange, error = false, label = 'Your rating', name = 'rating' }) {
  const [preview, setPreview] = useState(0);
  const shown = preview || value;
  function keyDown(event, current) {
    const keys = { ArrowRight: Math.min(5, current + 1), ArrowUp: Math.min(5, current + 1), ArrowLeft: Math.max(1, current - 1), ArrowDown: Math.max(1, current - 1), Home: 1, End: 5 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    onChange(keys[event.key]);
    event.currentTarget.parentElement.querySelector(`[data-value="${keys[event.key]}"]`)?.focus();
  }
  return <fieldset className={`star-input${error ? ' is-error' : ''}`} onMouseLeave={() => setPreview(0)}>
    <legend>{label}</legend><div role="radiogroup" aria-label={label} aria-required="true">
      {[1, 2, 3, 4, 5].map((n) => <label key={n} className="star-input-choice" data-active={shown >= n} onMouseEnter={() => setPreview(n)}>
        <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} onKeyDown={(event) => keyDown(event, value || n)} data-value={n} aria-label={`${n} out of 5 stars`} />
        <span aria-hidden="true">{shown >= n ? '★' : '☆'}</span>
      </label>)}
    </div><span className="star-input-value" aria-live="polite">{value ? `${value} out of 5` : 'Choose a rating'}</span>
    {error ? <span className="star-input-error" role="alert">Please choose a rating</span> : null}
  </fieldset>;
}
