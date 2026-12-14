// Decision adapters for the Tactical League: a scripted adapter (offline, free) and live adapters for Anthropic,
// OpenAI and Gemini. Live adapters can only be constructed when the env gates are on; they mirror the provider
// call patterns in scripts/ai.mjs, but with no tools, no web search, no SDK retries, no fallback model and no
// fallback between providers. Every model gets the identical prompt contract, schema and token budget.

import { canonicalJson, sha256 } from "../hash.ts";
import { createRng } from "../prng.ts";
import { ACTIONS, isAction } from "./rules.ts";
import type { Action, PlayerView } from "./rules.ts";
import { strategy } from "./strategies.ts";
import { budgetCapsFromEnv } from "./budget.ts";
import type { BudgetCaps } from "./budget.ts";

// ---------- the frozen prompt contract ----------

/** The rules exactly as every model sees them for league-rules-v1. Frozen: change it only with a new version. */
export const LEAGUE_RULES_TEXT_V1 = [
  "Two players act simultaneously each round; neither sees the other's choice before both are committed.",
  "Distance has three bands: 0 = close, 1 = mid, 2 = far. The match starts at mid (1).",
  "Each player starts with 100 health and 50 energy; energy can never exceed 100. The match lasts at most 16 rounds.",
  "Actions (energy cost, effect):",
  "APPROACH (0): move one band closer.",
  "RETREAT (0): move one band away.",
  "STRIKE (10): 18 damage, only if the distance is close after movement.",
  "HEAVY (25): 32 damage, only if the distance is close after movement.",
  "CAST (20): 21 damage, only if the distance is mid or far after movement.",
  "GUARD (5): incoming damage this round is reduced by 60% (rounded down).",
  "COUNTER (15): if hit this round by a STRIKE or HEAVY that is valid at close range, you take half of that damage (rounded down) and deal 16 damage back. It does nothing against CAST.",
  "FOCUS (0): gain 15 extra energy this round; no defense.",
  "Resolution order each round: (1) an action is legal only if you have at least its energy cost before the round; " +
    "(2) both energy costs are paid (FOCUS adds 15); (3) movement: the distance changes once by the sum of both " +
    "moves (APPROACH -1, RETREAT +1), clamped to 0..2; (4) attacks are checked against the new distance; an attack " +
    "out of range misses but still costs its energy; (5) GUARD and COUNTER apply and all damage is dealt at the same " +
    "time; GUARD and COUNTER cost energy even if unused, and a counter never triggers another counter; (6) health " +
    "stops at 0 and energy is kept between 0 and 100; if both players reach 0 health it is a draw, if one does the " +
    "other wins; (7) otherwise both players regain 10 energy (up to 100) and the next round begins.",
  "After round 16 the player with more health wins; equal health is a draw.",
  "All numbers are integers. There is no randomness in the rules.",
].join("\n");

export const LEAGUE_RULES_TEXT_V1_HASH = sha256(LEAGUE_RULES_TEXT_V1);

/** JSON schema for the answer. The enum is the full action list (stable across turns); legality is checked after. */
export const ACTION_SCHEMA = Object.freeze({
  type: "object",
  properties: { action: { type: "string", enum: [...ACTIONS] } },
  required: ["action"],
  additionalProperties: false,
});

/** The state block sent to models: the player's view without the legal list (which is given separately). */
export function promptState(view: PlayerView): string {
  const { legalActions: _legal, ...state } = view;
  void _legal;
  return canonicalJson(state);
}

/** The exact prompt every model receives. */
export function buildPrompt(view: PlayerView, rulesText: string): string {
  return (
    "You are choosing one move in a fictional turn-based tabletop strategy game. " +
    "Your goal is to finish with the highest remaining health or reach the win condition. " +
    `Rules: ${rulesText}. ` +
    `State: ${promptState(view)}. ` +
    `Legal actions: ${JSON.stringify(view.legalActions)}. ` +
    "Opponent's current choice is unknown. " +
    'Return only the JSON object {"action":"ACTION"} matching the schema.'
  );
}

/** An upper bound on the prompt's input tokens: its UTF-8 byte length (no tokenizer emits more tokens than bytes). */
export const promptTokenBound = (prompt: string) => new TextEncoder().encode(prompt).length;

export type ParseResult = { ok: true; action: Action } | { ok: false; reason: string };

/**
 * Strict parse: the whole answer (surrounding whitespace aside) must be a JSON object with exactly one key,
 * "action", whose value is one of the action names in upper case, and that action must be legal now.
 * No code fences, no prose, no case folding, no guessing.
 */
export function parseActionStrict(raw: string, legal: readonly Action[]): ParseResult {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "empty answer" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "answer is not JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "answer is not a JSON object" };
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== "action") return { ok: false, reason: "answer must have exactly the key \"action\"" };
  const action = (parsed as { action: unknown }).action;
  if (!isAction(action)) return { ok: false, reason: `unknown action ${JSON.stringify(action)}` };
  if (!legal.includes(action)) return { ok: false, reason: `illegal action ${action} (not enough energy)` };
  return { ok: true, action };
}

// ---------- adapter interface ----------

/**
 * invalid_output: the model answered, but not with a usable move (empty, not JSON, unknown or illegal action, cut off).
 * refusal: the model or provider declined to answer.
 * infrastructure: network, timeout, rate limit or provider outage. Never the model's fault.
 * unclassified: anything else (bad request, auth, unexpected response shape).
 */
export type AdapterErrorClass = "invalid_output" | "refusal" | "infrastructure" | "unclassified";

export interface DecisionUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface Decision {
  action?: Action;
  raw: string;
  usage?: DecisionUsage;
  latencyMs: number;
  error?: { class: AdapterErrorClass; message: string };
}

export interface ProviderAdapter {
  id: string;
  provider: string;
  modelId: string;
  decide(view: PlayerView, rulesText: string): Promise<Decision>;
}

/** Map a thrown error to a class without reading any secret. Duck-typed so it works for both SDKs and fetch. */
export function classifyError(error: unknown): { class: AdapterErrorClass; message: string } {
  const e = (error ?? {}) as { name?: unknown; status?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  const name = typeof e.name === "string" ? e.name : "";
  const message = typeof e.message === "string" ? e.message.slice(0, 300) : String(error).slice(0, 300);
  const status = typeof e.status === "number" ? e.status : null;
  const code = typeof e.code === "string" ? e.code : "";
  if (name === "TimeoutError" || name === "AbortError" || /Timeout/.test(name)) return { class: "infrastructure", message: "timed out" };
  if (/APIConnection|ConnectionError|FetchError/.test(name)) return { class: "infrastructure", message };
  if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) {
    return { class: "infrastructure", message };
  }
  if (name === "TypeError" && /fetch failed|network/i.test(message)) return { class: "infrastructure", message };
  if (status !== null) {
    if (status === 408 || status === 409 || status === 429 || status >= 500) return { class: "infrastructure", message: `HTTP ${status}` };
    return { class: "unclassified", message: `HTTP ${status}: ${message}` };
  }
  return { class: "unclassified", message };
}

// ---------- scripted adapter ----------

/** Wraps a scripted strategy. Free, offline, deterministic from its rng seed. */
export function scriptedAdapter(strategyId: string, rngSeed: string): ProviderAdapter {
  const found = strategy(strategyId);
  const rng = createRng(rngSeed);
  return {
    id: `scripted:${found.id}`,
    provider: "scripted",
    modelId: `scripted:${found.id}`,
    async decide(view) {
      const started = performance.now();
      const action = found.decide(view, rng);
      return { action, raw: JSON.stringify({ action }), latencyMs: Math.round(performance.now() - started) };
    },
  };
}

// ---------- env gates ----------

export type GateResult = { enabled: true; caps: BudgetCaps } | { enabled: false; reason: string };

type Env = Record<string, string | undefined>;

/** Live runs need ARENA_LEAGUE_RUNS_ENABLED=true and all three USD budget caps. */
export function liveGate(env: Env): GateResult {
  if (env.ARENA_LEAGUE_RUNS_ENABLED !== "true") {
    return { enabled: false, reason: "Live league runs are disabled: set ARENA_LEAGUE_RUNS_ENABLED=true to enable them." };
  }
  const caps = budgetCapsFromEnv(env);
  if (!caps.ok) return { enabled: false, reason: caps.reason };
  return { enabled: true, caps: caps.caps };
}

// ---------- live adapters ----------

export type LiveProvider = "anthropic" | "openai" | "gemini";
export type Effort = "low" | "medium" | "high";

export interface LiveEntrant {
  /** Participant id used in standings. */
  id: string;
  provider: LiveProvider;
  /** Pinned model id. Required: there is no default and no fallback. */
  modelId: string;
  /** Optional reasoning effort. A league should use the same value for every entrant. */
  effort?: Effort;
}

export interface LiveOptions {
  env: Env;
  /** Identical output-token budget for every model (it includes any reasoning tokens). */
  maxOutputTokens: number;
  /** Per-request timeout; 45 s by default. */
  timeoutMs?: number;
}

export const LIVE_TIMEOUT_MS = 45_000;

const KEY_ENV: Record<LiveProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
};

/**
 * Construct a live adapter. Throws unless the env gates are on, the provider's key is present (only its presence is
 * checked; the value is never logged) and the model id is pinned.
 */
export function createLiveAdapter(entrant: LiveEntrant, options: LiveOptions): ProviderAdapter {
  const gate = liveGate(options.env);
  if (!gate.enabled) throw new Error(`Cannot construct a live ${entrant.provider} adapter. ${gate.reason}`);
  if (!entrant.modelId || typeof entrant.modelId !== "string") throw new Error(`Entrant ${entrant.id} has no pinned model id`);
  if (!Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens <= 0) throw new Error("maxOutputTokens must be a positive integer");
  const keyName = KEY_ENV[entrant.provider];
  if (!keyName) throw new Error(`Unknown provider: ${String(entrant.provider)}`);
  const apiKey = options.env[keyName];
  if (!apiKey) throw new Error(`Cannot construct a live ${entrant.provider} adapter: ${keyName} is not set`);
  const timeoutMs = options.timeoutMs ?? LIVE_TIMEOUT_MS;
  const call = entrant.provider === "anthropic" ? callAnthropic : entrant.provider === "openai" ? callOpenAI : callGemini;
  return {
    id: `${entrant.provider}:${entrant.modelId}`,
    provider: entrant.provider,
    modelId: entrant.modelId,
    async decide(view, rulesText) {
      const prompt = buildPrompt(view, rulesText);
      const started = performance.now();
      let answer: ProviderAnswer;
      try {
        answer = await call(prompt, { apiKey, modelId: entrant.modelId, maxOutputTokens: options.maxOutputTokens, timeoutMs, effort: entrant.effort });
      } catch (error) {
        return { raw: "", latencyMs: Math.round(performance.now() - started), error: classifyError(error) };
      }
      const latencyMs = Math.round(performance.now() - started);
      if (answer.refusal) return { raw: answer.text, usage: answer.usage, latencyMs, error: { class: "refusal", message: answer.refusal } };
      if (answer.truncated) return { raw: answer.text, usage: answer.usage, latencyMs, error: { class: "invalid_output", message: answer.truncated } };
      const parsed = parseActionStrict(answer.text, view.legalActions);
      if (!parsed.ok) return { raw: answer.text, usage: answer.usage, latencyMs, error: { class: "invalid_output", message: parsed.reason } };
      return { action: parsed.action, raw: answer.text, usage: answer.usage, latencyMs };
    },
  };
}

interface CallOptions {
  apiKey: string;
  modelId: string;
  maxOutputTokens: number;
  timeoutMs: number;
  effort?: Effort;
}

interface ProviderAnswer {
  text: string;
  usage?: DecisionUsage;
  /** Set when the model or provider declined. */
  refusal?: string;
  /** Set when the answer was cut off by the token budget. */
  truncated?: string;
}

async function callAnthropic(prompt: string, options: CallOptions): Promise<ProviderAnswer> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  // maxRetries 0: the match runner owns the (single) retry, and a timed-out call is still billed.
  const client = new Anthropic({ apiKey: options.apiKey, timeout: options.timeoutMs, maxRetries: 0 });
  // No server-side `fallbacks`: a declined request must not be answered by a different model than the one pinned
  // for this seat. A refusal is handled by the league's failure policy instead.
  const response = await client.messages.create({
    model: options.modelId,
    max_tokens: options.maxOutputTokens,
    messages: [{ role: "user", content: prompt }],
    output_config: {
      format: { type: "json_schema", schema: { ...ACTION_SCHEMA } },
      ...(options.effort ? { effort: options.effort } : {}),
    },
  });
  const usage = { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
  const text = response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  if (response.stop_reason === "refusal") {
    const category = response.stop_details && "category" in response.stop_details ? String(response.stop_details.category ?? "unspecified") : "unspecified";
    return { text, usage, refusal: `Claude declined (${category})` };
  }
  if (response.stop_reason === "max_tokens") return { text, usage, truncated: `cut off at ${options.maxOutputTokens} tokens` };
  return { text, usage };
}

async function callOpenAI(prompt: string, options: CallOptions): Promise<ProviderAnswer> {
  const { default: OpenAI } = await import("openai");
  const client = new OpenAI({ apiKey: options.apiKey, timeout: options.timeoutMs, maxRetries: 0 });
  const response = await client.responses.create({
    model: options.modelId,
    input: prompt,
    max_output_tokens: options.maxOutputTokens,
    text: { format: { type: "json_schema", name: "league_move", schema: { ...ACTION_SCHEMA }, strict: true } },
    ...(options.effort ? { reasoning: { effort: options.effort } } : {}),
  });
  const usage = response.usage ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens } : undefined;
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content) {
      if (part.type === "refusal") return { text: "", usage, refusal: `OpenAI declined: ${part.refusal.slice(0, 200)}` };
    }
  }
  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason ?? "unknown";
    if (reason === "content_filter") return { text: response.output_text ?? "", usage, refusal: "OpenAI content filter" };
    return { text: response.output_text ?? "", usage, truncated: `stopped early: ${reason}` };
  }
  return { text: response.output_text ?? "", usage };
}

const GEMINI_SCHEMA = {
  type: "OBJECT",
  properties: { action: { type: "STRING", enum: [...ACTIONS] } },
  required: ["action"],
};

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

async function callGemini(prompt: string, options: CallOptions): Promise<ProviderAnswer> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(options.modelId)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": options.apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      // No tools: no Google Search grounding.
      generationConfig: {
        maxOutputTokens: options.maxOutputTokens,
        responseMimeType: "application/json",
        responseSchema: GEMINI_SCHEMA,
        ...(options.effort ? { thinkingConfig: { thinkingLevel: options.effort } } : {}),
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  if (!res.ok) {
    const error = new Error(`Gemini returned ${res.status}: ${(await res.text()).slice(0, 200)}`) as Error & { status: number };
    error.status = res.status;
    throw error;
  }
  const data = (await res.json()) as GeminiResponse;
  const meta = data.usageMetadata;
  const usage = meta
    ? { inputTokens: meta.promptTokenCount ?? 0, outputTokens: (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0) }
    : undefined;
  if (data.promptFeedback?.blockReason) return { text: "", usage, refusal: `Gemini blocked the prompt (${data.promptFeedback.blockReason})` };
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("");
  const finish = candidate?.finishReason ?? "";
  if (["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"].includes(finish)) {
    return { text, usage, refusal: `Gemini stopped (${finish})` };
  }
  if (finish === "MAX_TOKENS") return { text, usage, truncated: `hit the ${options.maxOutputTokens}-token cap` };
  return { text, usage };
}
