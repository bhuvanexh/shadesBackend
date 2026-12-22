import mongoose from 'mongoose';
import { NOTE_COLORS } from '../constants/profile.js';

// Phase 50: visitor sticky notes left on a person's 3D corkboard (IG-bio viral loop).
// Visitors need no account; notes wait in `pending` until the room owner approves them
// (a note the owner writes on their own board starts `approved`).
const roomNoteSchema = new mongoose.Schema(
  {
    hostId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    authorName: { type: String, trim: true, maxlength: 24, default: '' },
    text: { type: String, required: true, trim: true, maxlength: 90 },
    color: { type: String, enum: NOTE_COLORS, default: 'yellow' },
    tilt: { type: Number, min: -7, max: 7, default: 0 },
    status: { type: String, enum: ['pending', 'approved'], default: 'pending', index: true },
    deviceHash: { type: String, default: '' },
  },
  { timestamps: true },
);

roomNoteSchema.index({ hostId: 1, status: 1, createdAt: -1 });
roomNoteSchema.index({ hostId: 1, deviceHash: 1, status: 1 });

export default mongoose.model('RoomNote', roomNoteSchema);
