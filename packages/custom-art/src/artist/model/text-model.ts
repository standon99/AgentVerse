import type { JsonSchema } from '@agent-village/sim';
import type { TokenUsage } from '@agent-village/director';

/** Why a drawing request failed; each comes with a sentence for the user. */
export type ArtFailureKind =
  | 'no_key'
  | 'auth'
  | 'not_found'
  | 'rate_limited'
  | 'network'
  | 'server'
  | 'bad_request'
  | 'refusal'
  | 'max_tokens'
  | 'invalid_reply'
  | 'unknown';

export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/**
 * One request to a language model: stable instructions (cached by backends that cache), the
 * conversation, and the JSON Schema the reply must follow. The conversation always ends with a
 * user turn: no backend is ever given a prefilled reply to continue.
 */
export interface TextRequest {
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly schema: JsonSchema;
  /** A short name for the schema (OpenAI-style servers want one). */
  readonly schemaName: string;
  /** Room for the reply, and for thinking on models that think first. */
  readonly maxOutputTokens: number;
}

export type TextReply =
  | { readonly ok: true; readonly text: string; readonly usage: TokenUsage }
  | { readonly ok: false; readonly kind: ArtFailureKind; readonly message: string; readonly usage: TokenUsage };

/**
 * A language model behind one interface: the Claude API or a local OpenAI-compatible server.
 * `complete` never rejects: every failure is a result with a readable message, and `usage`
 * counts what was spent even when it failed.
 */
export interface TextModel {
  /** Shown to the user and stored in a piece's provenance, e.g. "claude-opus-5-5" or "local qwen3.5:9b". */
  readonly label: string;
  /** Key into a price table; local models cost nothing. */
  readonly priceKey: string;
  complete(request: TextRequest): Promise<TextReply>;
}
