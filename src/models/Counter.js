import mongoose from 'mongoose';

// Named sequences that must be handed out atomically, e.g. founding dot numbers (spec §7.3).
const counterSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  { versionKey: false },
);

export default mongoose.model('Counter', counterSchema);
