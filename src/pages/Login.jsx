import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { AuthCard } from '../components/AuthCard';
import { useAccount } from '../auth/account';
import { adoptUser } from '../cart/useCart';
import PageReady from './PageReady';

function safeNext(value, fallback) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.origin !== window.location.origin) return fallback;
    parsed.searchParams.delete('auth');
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }
  catch { return fallback; }
}

export default function Login({ emailValue = '' }) {
  const account = useAccount();
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  if (account.data) return <Navigate to={account.data.role === 'admin' ? '/admin' : '/account'} replace />;

  async function onSubmit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      const user = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: data.get('email'), password: data.get('password') }),
      });
      client.setQueryData(['account'], user);
      await adoptUser(user);
      const fallback = user.role === 'admin' ? '/admin' : '/account';
      const cleanSearch = new URLSearchParams(location.search);
      cleanSearch.delete('auth');
      const currentPage = `${location.pathname}${cleanSearch.size ? `?${cleanSearch}` : ''}${location.hash}`;
      const returnTarget = location.state?.from || (location.pathname !== '/' ? currentPage : '');
      navigate(returnTarget ? safeNext(returnTarget, fallback) : fallback, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <article className="route-page auth-page">
      <AuthCard className="auth-card--signin">
        <div className="auth-brand" role="img" aria-label="SANVI Audio"><span aria-hidden="true">S</span></div>
        <p className="route-kicker">Account</p>
        <h1>Sign in</h1>
        <form className="checkout-form auth-form" onSubmit={onSubmit}>
        <p className="route-lead">Use the email and password for your SANVI account.</p>
        {error ? <p className="form-alert" role="alert">{error}</p> : null}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" defaultValue={emailValue} required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" className="route-button" disabled={pending} aria-busy={pending}>
          {pending ? <><span className="button-spinner" aria-hidden="true" /> Signing in</> : 'Sign in'}
        </button>
        </form>
        <div className="auth-divider"><span>or</span></div>
        <nav className="auth-links" aria-label="More account options">
          <Link to="/register">Create an account</Link>
          <Link to="/forgot">Forgot password</Link>
        </nav>
      </AuthCard>
      <PageReady title="Sign in — SANVI Audio" description="Sign in to your SANVI Audio account." />
    </article>
  );
}
