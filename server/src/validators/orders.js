import { z } from 'zod';
import { envelope } from './envelope.js';
import { normalizePhilippinePhone } from '../../../shared/phone.js';

const address = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(80),
  region: z.string().trim().min(1).max(80),
  postal: z.string().trim().min(1).max(20),
  country: z.string().trim().min(1).max(80),
});

const phone = z.string().trim().min(1).max(24).transform((value, context) => {
  const normalized = normalizePhilippinePhone(value);
  if (!normalized) context.addIssue({ code: 'custom', message: 'Enter a Philippine mobile number, such as 09XXXXXXXXX or +639XXXXXXXXX.' });
  return normalized;
});

export const createSchema = envelope(z.object({
  email: z.string().trim().max(200).pipe(z.email({ error: 'Invalid email' })),
  phone,
  paymentMethod: z.literal('cod'),
  lines: z.array(z.object({
    productId: z.string().trim().min(1).max(80),
    colorId: z.string().trim().min(1).max(40),
    quantity: z.number().int().min(1).max(9),
  })).min(1).max(30),
  shippingAddress: address,
}));

export const lookupSchema = envelope(z.object({
  orderNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().max(254).pipe(z.email({ error: 'Invalid email' })),
}));
