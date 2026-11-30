import { z } from 'zod';
import { envelope } from './envelope.js';
import { GMAIL_MESSAGE, gmailEmailIssue, normalizeEmail } from '../utils/gmail.js';

const gmailSchema = z.string().max(254).transform(normalizeEmail).superRefine((email, context) => {
  const issue = gmailEmailIssue(email);
  if (issue) context.addIssue({ code: 'custom', message: issue === GMAIL_MESSAGE ? GMAIL_MESSAGE : issue });
});

const emailStringSchema = (max) => z.string().trim().max(max).pipe(z.email({ error: 'Invalid email' }));

export const loginSchema = envelope(z.object({
  email: emailStringSchema(200),
  password: z.string().min(1).max(200),
}));

export const registerSchema = envelope(z.object({
  name: z.string().trim().min(1).max(120),
  email: gmailSchema,
  password: z.string().min(12).max(200),
}));

export const passwordSchema = envelope(z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(12).max(200),
}));

export const emailSchema = envelope(z.object({
  // The form gives Gmail-only feedback, but this endpoint stays generic and
  // identical for known and unknown conventional email addresses.
  email: emailStringSchema(254).transform(normalizeEmail),
}));

export const resetSchema = envelope(z.object({
  token: z.string().trim().min(20).max(200),
  password: z.string().min(12).max(200),
}));
