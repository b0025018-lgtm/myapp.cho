export interface GeminiSchemaProperty {
  type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
  description?: string;
  nullable?: boolean;
  enum?: string[];
  items?: GeminiSchemaProperty;
  properties?: Record<string, GeminiSchemaProperty>;
  required?: string[];
}

export interface GeminiCallOptions<T> {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  responseSchema: GeminiSchemaProperty;
  temperature?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class GeminiApiError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = status;
  }
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export function validateGeminiApiKey(apiKey?: string): string {
  const trimmed = apiKey?.trim();
  if (!trimmed || trimmed === 'your_gemini_api_key_here') {
    throw new GeminiApiError(
      'GEMINI_API_KEY が設定されていません。apps/api/.dev.vars または Workers シークレットを設定してください。',
      503,
    );
  }
  return trimmed;
}

/**
 * Gemini API (Structured Outputs / responseSchema 必須) 呼び出しクライアント
 */
export async function callGeminiStructured<T>(options: GeminiCallOptions<T>): Promise<T> {
  const apiKey = validateGeminiApiKey(options.apiKey);
  const model = options.model?.trim() || 'gemini-3.5-flash';
  const fetchImpl = options.fetchFn ?? fetch;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 45_000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: options.userPrompt }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: options.responseSchema,
          temperature: options.temperature ?? 0.2,
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GeminiApiError('Gemini API の応答がタイムアウトしました。時間をおいて再試行してください。', 504);
    }
    throw new GeminiApiError('Gemini API への通信に失敗しました。', 502);
  } finally {
    clearTimeout(timeoutId);
  }

  const rawText = await response.text();
  let parsedResponse: GeminiGenerateContentResponse | null = null;
  try {
    parsedResponse = JSON.parse(rawText) as GeminiGenerateContentResponse;
  } catch {
    parsedResponse = null;
  }

  if (!response.ok) {
    const apiMessage = parsedResponse?.error?.message ?? rawText.slice(0, 200);
    if (response.status === 429) {
      throw new GeminiApiError(
        'Gemini API の利用上限（レート制限）に達しました。少し待ってから再試行してください。',
        429,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new GeminiApiError(
        'Gemini API キーが無効または権限不足です。設定を確認してください。',
        502,
      );
    }
    throw new GeminiApiError(
      `Gemini API エラー (${response.status}): ${apiMessage}`,
      502,
    );
  }

  const textPart = parsedResponse?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!textPart) {
    throw new GeminiApiError('Gemini API から有効なJSON結果が返却されませんでした。', 502);
  }

  try {
    return JSON.parse(textPart) as T;
  } catch {
    throw new GeminiApiError('Gemini API の返却結果をJSONとして解析できませんでした。', 502);
  }
}
