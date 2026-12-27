/**
 * Browser-safe Schema Type constants matching @google/genai's `Type` enum.
 * Kept client-side without importing @google/genai into browser bundles.
 */
export const Type = {
  TYPE_UNSPECIFIED: 'TYPE_UNSPECIFIED',
  STRING: 'STRING',
  NUMBER: 'NUMBER',
  INTEGER: 'INTEGER',
  BOOLEAN: 'BOOLEAN',
  ARRAY: 'ARRAY',
  OBJECT: 'OBJECT',
  NULL: 'NULL',
} as const;

function extractPromptText(contents: any, fallbackPrompt?: string): string {
  if (typeof fallbackPrompt === 'string' && fallbackPrompt.trim()) {
    return fallbackPrompt;
  }
  if (typeof contents === 'string') {
    return contents;
  }
  if (Array.isArray(contents)) {
    return contents
      .map((c: any) => {
        if (typeof c === 'string') return c;
        if (Array.isArray(c?.parts)) {
          return c.parts.map((p: any) => p?.text || '').filter(Boolean).join('\n');
        }
        return c?.text || JSON.stringify(c);
      })
      .filter(Boolean)
      .join('\n');
  }
  if (contents?.parts && Array.isArray(contents.parts)) {
    return contents.parts.map((p: any) => p?.text || '').filter(Boolean).join('\n');
  }
  return contents ? JSON.stringify(contents) : '';
}

/**
 * Universal Full-Stack Gemini Client Proxy.
 * Routes all `generateContent`, `generateContentStream`, and `embedContent`
 * calls from the browser to the Express server (`/api/assistant/*`, `/api/knowledge/embed`)
 * so `GEMINI_API_KEY` and the `@google/genai` SDK stay strictly server-side.
 */
export function getGeminiClient() {
  return {
    models: {
      generateContent: async (params: any) => {
        const promptText = extractPromptText(params.contents, params.prompt);

        const res = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptText,
            contents: params.contents,
            model: params.model || 'gemini-3.1-flash-lite',
            config: params.config,
            mode: params.mode || 'general',
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}: Failed to generate AI content`);
        }

        const responseText = data.text || '';
        return {
          text: responseText,
          candidates: data.candidates || [
            {
              content: {
                parts: [{ text: responseText }],
              },
            },
          ],
          model: data.model,
        };
      },

      generateContentStream: async function* (params: any) {
        const promptText = extractPromptText(params.contents, params.prompt);

        const res = await fetch('/api/assistant/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptText,
            contents: params.contents,
            model: params.model || 'gemini-3.1-flash-lite',
            config: params.config,
            mode: params.mode || 'general',
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || `HTTP ${res.status}: Failed to stream AI content`);
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('No readable stream');
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            const parsed = JSON.parse(payload);
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            if (parsed.text) {
              yield { text: parsed.text };
            }
          }
        }

        const remaining = buffer.trim();
        if (remaining.startsWith('data:')) {
          const payload = remaining.slice(5).trim();
          if (payload && payload !== '[DONE]') {
            const parsed = JSON.parse(payload);
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            if (parsed.text) {
              yield { text: parsed.text };
            }
          }
        }
      },

      embedContent: async (params: any) => {
        const text = extractPromptText(params.contents);
        const res = await fetch('/api/knowledge/embed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, model: params.model }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}: Failed to generate embedding`);
        }

        const values = Array.isArray(data.embedding) ? data.embedding : [];
        return {
          embedding: { values },
          embeddings: [{ values }],
          model: data.model,
        };
      },
    },
  };
}
