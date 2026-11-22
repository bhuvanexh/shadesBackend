// Embedding service stub for the smoke harness. Returns a deterministic
// 768-dim unit-norm vector derived from the input text — same text → same vector,
// so cosine-similarity tests are reproducible.
const DIMS = 768;

const hashSeed = (s) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const fakeVec = (text) => {
  let seed = hashSeed(String(text || '')) || 1;
  const vec = new Array(DIMS);
  for (let i = 0; i < DIMS; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    vec[i] = ((seed & 0xffff) / 0xffff) * 2 - 1;
  }
  let norm = 0;
  for (let i = 0; i < DIMS; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIMS; i++) vec[i] /= norm;
  return vec;
};

const embeddingService = {
  async embed(text) {
    return fakeVec(text);
  },
  async embedBatch(texts) {
    return texts.map((t) => fakeVec(t));
  },
};

export default embeddingService;
