import mongoose from 'mongoose';
import { canonicalEmail } from '../utils/gmail.js';

const addressSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, maxlength: 40 },
    line1: { type: String, required: true, maxlength: 200 },
    city: { type: String, required: true, maxlength: 80 },
    region: { type: String, required: true, maxlength: 80 },
    postal: { type: String, required: true, maxlength: 20 },
    country: { type: String, required: true, maxlength: 80 },
  },
  { _id: false },
);

const reviewPromptStateSchema = new mongoose.Schema({
  productId: { type: String, required: true, maxlength: 60 },
  snoozedUntil: { type: Date, default: null },
  dismissed: { type: Boolean, default: false },
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /.+@.+\..+/,
    },
    canonicalEmail: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 24, default: '' },
    role: { type: String, required: true, enum: ['customer', 'admin'], default: 'customer' },
    addresses: { type: [addressSchema], default: [] },
    reviewPromptStates: {
      type: [reviewPromptStateSchema],
      default: [],
      validate: { validator: (states) => states.length <= 100, message: 'Review prompt choices exceed the account limit.' },
    },
    isActive: { type: Boolean, required: true, default: true },
    deletedAt: { type: Date, default: null, index: true },
    lastSignInAt: { type: Date, default: null },
    placeholder: { type: Boolean, required: true, default: false },
    // Password reset. The raw token is emailed (logged, until a provider exists).
    // Only the hash is stored, and it expires.
    resetTokenHash: { type: String, select: false },
    resetExpires: { type: Date, select: false },
  },
  { timestamps: true },
);

userSchema.pre('validate', function setCanonicalEmail() {
  if (this.email) this.email = this.email.trim().toLowerCase();
  this.canonicalEmail = canonicalEmail(this.email);
});

export const User = mongoose.model('User', userSchema);
