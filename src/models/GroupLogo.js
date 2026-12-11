import mongoose from 'mongoose';

// A group's logo (Phase 39): the small image itself (at most 150 KB; the admin's browser shrinks it
// to 256 px WebP first), kept in its own collection so group documents and lists stay light. It is
// served from /groups/:slug/logo with a long cache, keyed by `hash` (also stored on the group as
// `logoHash`, which changes whenever the logo does). No S3 and no new service: it's backed up with
// the database every night.
const groupLogoSchema = new mongoose.Schema(
  {
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'OrganizingGroup',
      required: true,
      unique: true,
    },
    mime: { type: String, enum: ['image/png', 'image/jpeg', 'image/webp'], required: true },
    hash: { type: String, required: true },
    bytes: { type: Number, required: true },
    data: { type: Buffer, required: true },
    // Where it came from, for the admin's reference: an upload, or the group's Instagram picture.
    source: { type: String, enum: ['upload', 'instagram'], default: 'upload' },
  },
  { timestamps: true },
);

export default mongoose.model('GroupLogo', groupLogoSchema);
