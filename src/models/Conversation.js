import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema(
  {
    participants: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      required: true,
      validate: (v) => v.length === 2,
    },
    lastMessageAt: Date,
  },
  { timestamps: true },
);

conversationSchema.index({ participants: 1 });

export default mongoose.model('Conversation', conversationSchema);
