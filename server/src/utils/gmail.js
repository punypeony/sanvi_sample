export const GMAIL_MESSAGE = 'Please use a Gmail address (name@gmail.com).';

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function gmailEmailIssue(value) {
  const email = normalizeEmail(value);
  const pieces = email.split('@');
  if (pieces.length !== 2 || !pieces[1]) return 'Enter an email address in the format name@gmail.com.';
  if (pieces[1] !== 'gmail.com') return GMAIL_MESSAGE;
  const [wholeLocal] = pieces;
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

export function canonicalEmail(value) {
  const email = normalizeEmail(value);
  const at = email.lastIndexOf('@');
  if (at < 0 || email.slice(at + 1) !== 'gmail.com') return email;
  const local = email.slice(0, at).split('+', 1)[0].replaceAll('.', '');
  return `${local}@gmail.com`;
}
