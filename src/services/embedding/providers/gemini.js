import { GoogleGenerativeAI } from '@google/generative-ai';
import { gemini } from '../../../config/env.js';

class GeminiProvider {
  constructor() {
    this.client = new GoogleGenerativeAI(gemini.apiKey);
    this.model = this.client.getGenerativeModel({ model: 'gemini-embedding-001' });
  }

  async embed(text) {
    const result = await this.model.embedContent(text);
    return result.embedding.values;
  }

  async embedBatch(texts) {
    return Promise.all(texts.map((t) => this.embed(t)));
  }
}

export default GeminiProvider;
