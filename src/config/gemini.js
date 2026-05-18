import { GoogleGenerativeAI } from '@google/generative-ai';
import { gemini } from './env.js';

const geminiClient = new GoogleGenerativeAI(gemini.apiKey);

export default geminiClient;
