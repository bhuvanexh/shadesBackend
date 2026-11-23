import mongoose from 'mongoose';

// Someone's result on someone else's Interlinked test. The latest result per (test, taker) is kept.
// `slug` is a random public id: result cards are shareable by link, so the id must not be guessable.
export const VERDICTS = Object.freeze(['Interlinked', 'Within baseline', 'Off baseline']);

const interlinkedResultSchema = new mongoose.Schema(
  {
    testId: { type: mongoose.Schema.Types.ObjectId, ref: 'InterlinkedTest', required: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    takerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    slug: { type: String, required: true, unique: true },
    percent: { type: Number, required: true, min: 0, max: 100 },
    verdict: { type: String, enum: VERDICTS, required: true },
    shared: {
      type: [{ title: String, kind: String, shade: String, _id: false }],
      default: [],
    },
    reason: { type: String, default: '' },
  },
  { timestamps: true },
);

interlinkedResultSchema.index({ testId: 1, takerId: 1 }, { unique: true });

export default mongoose.model('InterlinkedResult', interlinkedResultSchema);
