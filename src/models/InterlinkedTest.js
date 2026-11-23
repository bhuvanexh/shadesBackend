import mongoose from 'mongoose';

// The Interlinked test (spec §11.2): one reusable link per person, /i/:code.
const interlinkedTestSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  },
  { timestamps: true },
);

export default mongoose.model('InterlinkedTest', interlinkedTestSchema);
