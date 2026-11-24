import mongoose from 'mongoose';

// The Interlinked test (spec §11.2): one reusable link per person, /i/:code.
const interlinkedTestSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    // Opened by someone other than the owner (launch board, spec §14). A count, not who.
    opens: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.model('InterlinkedTest', interlinkedTestSchema);
