import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    productId: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    text: { type: String, default: '', maxlength: 2000 },
    colorway: { type: String, default: '' },
    status: { type: String, required: true, enum: ['published', 'hidden'] },
    placeholder: { type: Boolean, required: true, default: false },
    legacy: { type: Boolean, required: true, default: false },
    verifiedPurchase: { type: Boolean, required: true, default: false },
  },
  { timestamps: true, id: false },
);

reviewSchema.index({ productId: 1, userId: 1 }, { unique: true });

export const Review = mongoose.model('Review', reviewSchema);
