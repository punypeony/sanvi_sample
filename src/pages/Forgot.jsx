import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import { AuthCard } from '../components/AuthCard';
import PageReady from './PageReady';

function emailProblem(value) {
  const email = String(value || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[1]) return 'Enter an email address in the format name@gmail.com.';
  if (parts[1] !== 'gmail.com') return 'Please use a Gmail address (name@gmail.com).';
  if (parts[0].length < 6) return 'The part before @ must be at least 6 characters.';
  if (parts[0].length > 30) return 'The part before @ must be no more than 30 characters.';
  const [wholeLocal] = parts;
  const [local, ...tags] = wholeLocal.split('+');
  if (!/^[a-z0-9.]+$/.test(local) || (tags.length && tags.some((tag) => !/^[a-z0-9.-]+$/.test(tag)))) {
    return 'Use only letters, numbers, dots, and a Gmail +tag.';
  }
  if (tags.length > 1 || (wholeLocal.includes('+') && !tags[0])) return 'Enter a valid Gmail +tag.';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return 'Dots cannot start or end the name, or appear together.';
  }
  return '';
}

export default function Forgot({ emailValue = '' }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState(emailValue);
  const [emailError, setEmailError] = useState('');

  function validateEmail(value = email) {
    const normalized = value.trim().toLowerCase();
    setEmail(normalized);
    const issue = emailProblem(normalized);
    setEmailError(issue);
    return !issue;
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (!validateEmail()) {
      event.currentTarget.elements.email.focus();
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await api('/api/auth/forgot', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setMessage(result.message);
    } catch (err) {
      if (!err.status) setError('We could not reach the server. Your email is still here; please try again.');
      else if (err.status === 429) setError('Too many attempts, try again in a few minutes');
      else if (err.status >= 500) setError('Something went wrong. Please try again.');
      else if (err.status === 400 || err.status === 422) setEmailError(emailProblem(email) || 'Check the email and try again.');
      else setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page auth-page">
      <AuthCard>
        <p className="route-kicker">Account</p>
        <h1>Reset password</h1>
        <form className="checkout-form auth-form" onSubmit={onSubmit}>
        <p className="route-lead">
          If the email is registered, the API logs a reset link. A real email provider is not connected yet.
        </p>
        <p className="form-alert" role="alert" aria-live="assertive">{error}</p>
        {message ? <p role="status">{message}</p> : null}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" maxLength={254} required
            autoCapitalize="none" spellCheck="false" value={email}
            aria-describedby="forgot-email-hint forgot-email-error" aria-invalid={Boolean(emailError)}
            onChange={(event) => { setEmail(event.target.value); setEmailError(''); setError(''); }}
            onBlur={(event) => validateEmail(event.target.value)} />
          <span id="forgot-email-hint" className="field-hint">Gmail only</span>
          <span id="forgot-email-error" className="form-alert" aria-live="polite">{emailError}</span>
        </label>
        <button type="submit" className="route-button" disabled={pending} aria-busy={pending}>
          {pending ? <><span className="button-spinner" aria-hidden="true" /> Sending…</> : 'Send reset link'}
        </button>
        </form>
        <nav className="auth-links auth-links--single" aria-label="Sign in">
          <Link to="/login">Back to sign in</Link>
        </nav>
      </AuthCard>
      <PageReady title="Reset password — SANVI Audio" description="Request a password reset link." />
    </article>
  );
}
