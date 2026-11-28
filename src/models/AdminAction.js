import mongoose from 'mongoose';

// Audit log (spec §14): one row per admin action that changed something. Kept forever (DECISIONS,
// Phase 9). No IP addresses or emails: the actor, the route, the target and a short summary.
const adminActionSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // 'api' for requests, 'cli' for scripts such as admin:promote, 'job' for background work such
    // as the catalogue reconcile's automatic merges.
    via: { type: String, enum: ['api', 'cli', 'job'], default: 'api' },
    // e.g. 'POST /events/admin/events/:id/approve' or 'cli admin:promote'.
    action: { type: String, required: true },
    targetId: { type: String, default: null },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: Number, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

adminActionSchema.index({ createdAt: -1 });
adminActionSchema.index({ actorId: 1, createdAt: -1 });
adminActionSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model('AdminAction', adminActionSchema);
