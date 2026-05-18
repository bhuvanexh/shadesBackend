import GeminiProvider from './providers/gemini.js';

class EmbeddingService {
  constructor(provider) {
    this.provider = provider;
  }

  async embed(text) {
    return this.provider.embed(text);
  }

  async embedBatch(texts) {
    return this.provider.embedBatch(texts);
  }
}

export default new EmbeddingService(new GeminiProvider());
