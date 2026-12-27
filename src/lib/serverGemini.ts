import { GoogleGenAI } from '@google/genai';

let cachedKey: string | null = null;
let cachedClient: GoogleGenAI | null = null;

/**
 * Shared server-side GoogleGenAI factory with required telemetry header.
 */
export function getServerGeminiClient(explicitApiKey?: string): GoogleGenAI {
  const apiKey = (
    explicitApiKey ||
    process.env.GEMINI_API_KEY ||
    ''
  ).trim();

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in environment');
  }

  if (cachedClient && cachedKey === apiKey) {
    return cachedClient;
  }

  cachedKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedClient;
}
