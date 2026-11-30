// The only fetch. Cookies go with every call. State-changing calls send the
// CSRF token from GET /api/auth/csrf.

let csrfToken = '';

function networkFailure() {
  const error = new Error('We could not reach the server. Check your connection and try again.');
  error.code = 'NETWORK_ERROR';
  return error;
}

function friendlyError(data, status) {
  const error = data?.error;
  const code = error && typeof error === 'object' ? error.code : '';
  const messages = {
    UNAUTHENTICATED: 'Please sign in to continue.',
    FORBIDDEN: 'You do not have permission to do that.',
    NOT_FOUND: 'That page or item could not be found.',
    RATE_LIMITED: 'Too many attempts, try again in a few minutes',
    INTERNAL_ERROR: 'Something went wrong. Please try again.',
  };
  if (code === 'DUPLICATE_GMAIL') return 'An account with this Gmail already exists';
  if (messages[code]) return messages[code];
  if (code === 'VALIDATION_ERROR') return error.message || 'Check the information and try again.';
  if (code === 'CONFLICT') return error.message || 'This change conflicts with the current account state.';
  return (error && typeof error === 'object' ? error.message : error)
    || (status >= 500 ? 'Something went wrong. Please try again.' : 'Request failed.');
}

async function readToken() {
  let response;
  try {
    response = await fetch('/api/auth/csrf', { credentials: 'include' });
  } catch {
    throw networkFailure();
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) {
    const error = new Error(friendlyError(data, response.status) || 'The session check failed.');
    error.status = response.status;
    throw error;
  }
  csrfToken = data.token;
  return csrfToken;
}

export async function api(path, options = {}, retry = true) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body && !isForm && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('x-csrf-token', csrfToken || await readToken());
  }

  let response;
  try {
    response = await fetch(path, { ...options, method, headers, credentials: 'include' });
  } catch {
    throw networkFailure();
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 403 && retry && /csrf/i.test(data.error?.message || data.error || '')) {
    csrfToken = '';
    return api(path, options, false);
  }
  if (response.status === 401 && method !== 'GET' && method !== 'HEAD') {
    window.dispatchEvent(new Event('sanvi:auth-required'));
  }
  if (!response.ok) {
    const error = new Error(friendlyError(data, response.status));
    error.code = data.error?.code;
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
