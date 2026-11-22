import mongoose from 'mongoose';

const blockListSchema = new mongoose.Schema(
  {
    blockerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    blockedId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: true },
);

blockListSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

export default mongoose.model('BlockList', blockListSchema);
