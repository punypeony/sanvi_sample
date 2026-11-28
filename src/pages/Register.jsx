import { useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { AuthCard } from '../components/AuthCard';
import { useAccount } from '../auth/account';
import { adoptUser } from '../cart/useCart';
import PageReady from './PageReady';

function emailProblem(value) {
  const email = String(value || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[1]) return 'Enter an email address in the format name@gmail.com.';
  if (parts[1] !== 'gmail.com') return 'Please use a Gmail address (name@gmail.com).';
  const [wholeLocal] = parts;
  const [local, ...tags] = wholeLocal.split('+');
  if (local.length < 6) return 'The part before @ must be at least 6 characters.';
  if (local.length > 30) return 'The part before @ must be no more than 30 characters.';
  if (!/^[a-z0-9.]+$/.test(local) || (tags.length && tags.some((tag) => !/^[a-z0-9.-]+$/.test(tag)))) {
    return 'Use only letters, numbers, dots, and a Gmail +tag.';
  }
  if (tags.length > 1 || (wholeLocal.includes('+') && !tags[0])) return 'Enter a valid Gmail +tag.';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return 'Dots cannot start or end the name, or appear together.';
  }
  return '';
}

export default function Register({ emailValue = '' }) {
  const account = useAccount();
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const emailRef = useRef(null);
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);
  const [values, setValues] = useState({ name: '', email: emailValue, password: '', confirm: '' });
  const [emailError, setEmailError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  if (account.isPending) {
    return <article className="route-page auth-page"><AuthCard><p role="status">Checking your account…</p></AuthCard></article>;
  }
  if (account.isError) {
    return (
      <article className="route-page auth-page">
        <AuthCard>
          <p className="form-alert" role="alert">We could not check your sign-in status.</p>
          <button type="button" className="route-button" onClick={() => account.refetch()}>Try again</button>
        </AuthCard>
      </article>
    );
  }
  if (account.data) return <Navigate to="/account" replace />;

  function update(field, value) {
    setValues((current) => ({ ...current, [field]: value }));
    if (field === 'email' && emailError) setEmailError('');
    if (field === 'confirm' && confirmError) setConfirmError('');
    if (error) setError('');
  }

  function validateEmail() {
    const normalized = values.email.trim().toLowerCase();
    setValues((current) => ({ ...current, email: normalized }));
    const issue = emailProblem(normalized);
    setEmailError(issue);
    return !issue;
  }

  async function onSubmit(event) {
    event.preventDefault();
    setError('');
    const name = values.name.trim();
    if (!name) {
      setError('Enter your name.');
      event.currentTarget.elements.name.focus();
      return;
    }
    if (!validateEmail()) {
      emailRef.current?.focus();
      return;
    }
    if (values.password.length < 12) {
      setError('Use a password with at least 12 characters.');
      passwordRef.current?.focus();
      return;
    }
    if (values.password !== values.confirm) {
      setConfirmError('Those passwords do not match.');
      confirmRef.current?.focus();
      return;
    }

    setPending(true);
    try {
      const user = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email: values.email, password: values.password }),
      });
      client.setQueryData(['account'], user);
      await adoptUser(user);
      const continueCheckout = location.state?.from === '/checkout';
      navigate(continueCheckout ? '/checkout' : '/account', {
        replace: true,
        state: continueCheckout ? undefined : { notice: 'Your account is ready. You are signed in.' },
      });
    } catch (err) {
      if (!err.status) setError('We could not reach the server. Your details are still here; please try again.');
      else if (err.status === 409) setError('An account with this Gmail already exists');
      else if (err.status === 429) setError('Too many attempts, try again in a few minutes');
      else if (err.status >= 500) setError('Something went wrong. Please try again.');
      else if (err.status === 400 || err.status === 422) {
        setEmailError(emailProblem(values.email) || 'Check the information and try again.');
        emailRef.current?.focus();
      } else setError(err.message || 'We could not create your account. Please try again.');
    } finally {
      setPending(false);
    }
  }

  const passwordLongEnough = values.password.length >= 12;

  return (
    <article className="route-page auth-page">
      <AuthCard className="auth-card--register">
        <p className="route-kicker">Account</p>
        <h1>Create an account</h1>
        <form className="checkout-form auth-form" onSubmit={onSubmit} noValidate>
        <p className="route-lead">
          Your account keeps your saved details and order history together.
        </p>
        <p className="form-alert" role="alert" aria-live="assertive">{error}</p>
        <label>
          Name
          <input name="name" type="text" autoComplete="name" maxLength={120} required
            value={values.name} onChange={(event) => update('name', event.target.value)} />
        </label>
        <label>
          Email
          <input ref={emailRef} name="email" type="email" autoComplete="email" required maxLength={254}
            autoCapitalize="none" spellCheck="false" aria-describedby="register-email-hint register-email-error"
            aria-invalid={Boolean(emailError)} value={values.email}
            onChange={(event) => update('email', event.target.value)}
            onBlur={validateEmail} />
          <span id="register-email-hint" className="field-hint">Gmail only</span>
          <span id="register-email-error" className="form-alert" aria-live="polite">{emailError}</span>
        </label>
        <label>
          Password
          <span className="password-entry">
            <input ref={passwordRef} name="password" type={showPassword ? 'text' : 'password'}
              autoComplete="new-password" maxLength={200} required aria-describedby="password-rules"
              value={values.password} onChange={(event) => update('password', event.target.value)} />
            <button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword} onClick={() => setShowPassword((shown) => !shown)}>
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </span>
          <span id="password-rules" className="field-hint" aria-live="polite">
            <span aria-hidden="true">{passwordLongEnough ? '✓' : '○'} </span>
            At least 12 characters {passwordLongEnough ? '— met' : ''}
          </span>
        </label>
        <label>
          Confirm password
          <input ref={confirmRef} name="confirm" type={showPassword ? 'text' : 'password'}
            autoComplete="new-password" maxLength={200} required aria-describedby="confirm-error"
            aria-invalid={Boolean(confirmError)} value={values.confirm}
            onChange={(event) => update('confirm', event.target.value)}
            onBlur={() => setConfirmError(values.confirm && values.confirm !== values.password ? 'Those passwords do not match.' : '')} />
          <span id="confirm-error" className="form-alert" aria-live="polite">{confirmError}</span>
        </label>
        <button type="submit" className="route-button" disabled={pending} aria-busy={pending}>
          {pending ? <><span className="button-spinner" aria-hidden="true" /> Creating account…</> : 'Create account'}
        </button>
        </form>
        <nav className="auth-links auth-links--single" aria-label="Account sign in">
          <Link to="/login">Already have an account</Link>
        </nav>
      </AuthCard>
      <PageReady title="Create an account — SANVI Audio" description="Create a SANVI Audio account." />
    </article>
  );
}
