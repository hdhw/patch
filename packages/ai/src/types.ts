export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export interface ChatRequest {
  model: string;
  system: string;
  /** Large text that several requests share. Sent first, and marked for prompt caching where the provider supports it. */
  context?: string;
  messages: ChatMessage[];
  /** Upper bound on output, including reasoning tokens. */
  maxTokens: number;
  /** Asks the provider to constrain output to this JSON schema. Callers still validate the result. */
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}

/** Counts reported by the provider. Null means it did not report one; Patch never fills the gap with a guess. */
export interface Usage { input: number | null; cached: number | null; output: number | null }

export type StreamPart =
  | { type: 'text'; text: string }
  | { type: 'end'; usage: Usage; stop: 'end' | 'length' | 'refusal' };

export interface Adapter {
  stream(req: ChatRequest): AsyncIterable<StreamPart>;
  embed(model: string, inputs: string[], signal?: AbortSignal): Promise<{ vectors: number[][]; tokens: number | null }>;
  /** Lists model IDs. Doubles as the connection test. */
  models(): Promise<string[]>;
}

export interface ProviderConfig { baseUrl: string; apiKey: string | null; allowPrivateNetwork: boolean }

export class AiError extends Error {
  /** True when the same request may succeed later or elsewhere. */
  readonly retryable: boolean;
  readonly status: number | null;
  constructor(message: string, { retryable = false, status = null }: { retryable?: boolean; status?: number | null } = {}) {
    super(message);
    this.retryable = retryable;
    this.status = status;
  }
}
