import { z } from 'zod';
import { envelope } from './envelope.js';
import { GMAIL_MESSAGE, gmailEmailIssue, normalizeEmail } from '../utils/gmail.js';

const id = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid user id.');
const email = z.string().max(254).transform(normalizeEmail).superRefine((value, context) => {
  const issue = gmailEmailIssue(value);
  if (issue) context.addIssue({ code: z.ZodIssueCode.custom, message: issue === GMAIL_MESSAGE ? GMAIL_MESSAGE : issue });
});
const accountEmail = z.string().trim().email().max(254).transform(normalizeEmail);
const phone = z.string().trim().max(24).optional().default('');
const version = z.string().datetime({ offset: true });
const role = z.enum(['customer', 'admin']);
const password = z.string().min(12).max(200);

export const usersListSchema = envelope(
  z.object({}).optional(), z.object({}).optional(), z.object({
    q: z.string().trim().max(100).optional(),
    role: role.optional(),
    status: z.enum(['active', 'deactivated', 'deleted']).default('active'),
    sort: z.enum(['createdAt', 'name', 'lastOrder']).default('createdAt'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().refine((n) => [10, 25, 50].includes(n)).default(10),
  }),
);

export const userIdSchema = envelope(z.object({}).optional(), z.object({ id }));

export const createUserSchema = envelope(z.object({
  name: z.string().trim().min(1).max(120),
  email,
  phone,
  role,
  generate: z.boolean().default(false),
  password: password.optional(),
}).strict().superRefine((value, context) => {
  if (value.generate === Boolean(value.password)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['password'], message: 'Choose a password or generate one.' });
  }
}));

export const updateUserSchema = envelope(z.object({
  name: z.string().trim().min(1).max(120),
  email: accountEmail,
  phone,
  role,
  isActive: z.boolean(),
  expectedUpdatedAt: version,
}).strict(), z.object({ id }));

export const resetUserPasswordSchema = envelope(z.object({
  expectedUpdatedAt: version,
}).strict(), z.object({ id }));

export const deleteUserSchema = envelope(z.object({
  email: accountEmail,
  expectedUpdatedAt: version,
}).strict(), z.object({ id }));
