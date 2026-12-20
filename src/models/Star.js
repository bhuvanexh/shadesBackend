import mongoose from 'mongoose';

// Shooting stars (Phase 43, spec §7.6): a message to Delhi (a title and a one-liner) that crosses
// the night sky for 45 days. Anyone can send or catch one, no account needed. Stars are anonymous:
// nothing about the sender is ever shown. userId (when signed in) is kept only for "your star was
// caught" notifications and "your stars".
const starSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    kind: { type: String, enum: ['say', 'recommend'], default: 'say' },
    item: {
      type: new mongoose.Schema(
        {
          catalogItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CatalogItem' },
          kind: String,
          title: String,
          subtitle: String,
          thumbUrl: String,
        },
        { _id: false },
      ),
      default: null,
    },
    line: { type: String, default: '', maxlength: 140 },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    // Who sent it: a hash of the browser's random device id (for "your stars" and limits).
    deviceHash: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    catches: { type: Number, default: 0 },
    reports: { type: Number, default: 0 },
    // Hidden after 3 reports from different phones, or by an admin; restorable in admin.
    hidden: { type: Boolean, default: false, index: true },
    hiddenReason: { type: String, enum: ['', 'reports', 'admin'], default: '' },
  },
  { timestamps: true },
);

// Gone a day after it burns out (kept a little longer so late "your stars" views still resolve).
starSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });
starSchema.index({ hidden: 1, expiresAt: 1, createdAt: -1 });

export default mongoose.model('Star', starSchema);
