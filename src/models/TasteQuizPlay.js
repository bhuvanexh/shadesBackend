import mongoose from 'mongoose';

// One friend's go at a quiz (Phase 55). No account: a name they typed and a hash of this phone's
// random id. Deleted with the quiz and with its owner's account.
const tasteQuizPlaySchema = new mongoose.Schema(
  {
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'TasteQuiz', required: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    deviceHash: { type: String, required: true },
    name: { type: String, required: true, maxlength: 40 },
    answers: { type: [Number], required: true },
    score: { type: Number, required: true },
  },
  { timestamps: true },
);
tasteQuizPlaySchema.index({ quizId: 1, deviceHash: 1 }, { unique: true });
tasteQuizPlaySchema.index({ quizId: 1, score: -1, createdAt: 1 });

export default mongoose.model('TasteQuizPlay', tasteQuizPlaySchema);
