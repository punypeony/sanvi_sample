import { z } from 'zod';
import { envelope } from './envelope.js';
import { slugParams } from './products.js';

export const listSchema = envelope(z.object({}).optional(), slugParams, z.object({
  sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  rating: z.coerce.number().int().min(1).max(5).optional(),
}));

export const createSchema = envelope(z.object({
  rating: z.number().int().min(1).max(5),
  text: z.string().max(2000).optional().default(''),
  productId: z.string().trim().min(1).max(60).optional(),
}), slugParams);

export const moderateSchema = envelope(
  z.object({ status: z.enum(['published', 'hidden']) }),
  z.object({ id: z.string().trim().min(1).max(40) }),
);

export const deleteSchema = envelope(
  z.object({ confirmation: z.string().trim().min(1).max(40) }),
  z.object({ id: z.string().trim().min(1).max(40) }),
);

export const adminListSchema = envelope(
  z.object({}).optional(),
  z.object({}).optional(),
  z.object({
    productId: z.string().trim().max(60).optional(),
    rating: z.coerce.number().int().min(1).max(5).optional(),
    status: z.enum(['published', 'hidden']).optional(),
    q: z.string().trim().max(100).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    sort: z.enum(['date', 'rating']).default('date'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
);

export const reviewPromptStateSchema = envelope(
  z.object({ action: z.enum(['later', 'dismiss']) }),
  z.object({ productId: z.string().trim().min(1).max(60) }),
);
