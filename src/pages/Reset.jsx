import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { AuthCard } from '../components/AuthCard';
import PageReady from './PageReady';

export default function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const token = location.state?.resetToken || params.get('token') || '';
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') || '');
    if (password !== data.get('confirm')) {
      setError('Those passwords do not match.');
      return;
    }
    setError('');
    setPending(true);
    try {
      await api('/api/auth/reset', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      navigate('/?auth=signin', { replace: true, state: location.state });
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page auth-page">
      <AuthCard>
        <p className="route-kicker">Account</p>
        <h1>Choose a new password</h1>
      {token ? (
        <form className="checkout-form auth-form" onSubmit={onSubmit}>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          <label>
            New password
            <input name="password" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          <label>
            Confirm password
            <input name="confirm" type="password" autoComplete="new-password" minLength={12} required />
          </label>
          <button type="submit" className="route-button" disabled={pending} aria-busy={pending}>
            {pending ? <><span className="button-spinner" aria-hidden="true" /> Saving</> : 'Save password'}
          </button>
        </form>
      ) : (
        <p className="route-lead">This reset link is missing its token.</p>
      )}
        <nav className="auth-links auth-links--single" aria-label="Password reset options">
          <Link to="/forgot">Request a new link</Link>
        </nav>
      </AuthCard>
      <PageReady title="Choose a new password — SANVI Audio" description="Set a new SANVI Audio password." />
    </article>
  );
}
