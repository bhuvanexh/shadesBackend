import mongoose from 'mongoose';

// "How well do you know @name?" (Phase 55, spec §11.6): one live quiz per person, at /q/:code. The
// questions are frozen when it is made, so everyone answers the same ones.
const questionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    prompt: { type: String, required: true },
    options: { type: [String], required: true },
    answer: { type: Number, required: true },
  },
  { _id: false },
);

const tasteQuizSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    questions: { type: [questionSchema], required: true },
  },
  { timestamps: true },
);

export default mongoose.model('TasteQuiz', tasteQuizSchema);
