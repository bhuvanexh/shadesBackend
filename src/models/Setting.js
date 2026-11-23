import mongoose from 'mongoose';

// Small runtime settings admins can change without a deploy, e.g. Base slow mode.
// One document per key: { _id: 'base', value: { slowMode: false } }.
const settingSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

export default mongoose.model('Setting', settingSchema);
