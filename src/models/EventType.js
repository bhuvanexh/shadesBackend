import mongoose from 'mongoose';

const eventTypeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 50 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9-]+$/,
    },
    emoji: { type: String, default: '✨', maxlength: 8 },
    color: { type: String, default: '#ef7396', match: /^#[0-9a-fA-F]{6}$/ },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.model('EventType', eventTypeSchema);
