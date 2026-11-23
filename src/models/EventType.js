import mongoose from 'mongoose';

// Event types (spec §13). `shade` drives the shade chips in Events mode: Music → music,
// Film & Art → film, Books → books, all others → other. The admin can change it.
export const EVENT_SHADES = Object.freeze(['music', 'film', 'books', 'other']);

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
    shade: { type: String, enum: EVENT_SHADES, default: 'other', index: true },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

/** The default shade for a type slug (migration and seeding). */
export const defaultShadeFor = (slug) =>
  ({ music: 'music', 'film-art': 'film', books: 'books' })[slug] || 'other';

export default mongoose.model('EventType', eventTypeSchema);
