// Cost guard for live league runs. Every model decision first reserves its worst-case cost (max input tokens and
// max output tokens at the configured price, for the first attempt and the one allowed retry), then reconciles
// the actual usage or releases the reservation. A reservation is refused when the model's price is unknown or
// when the daily, total or per-match cap would be exceeded. Pure apart from the injected ledger and clock.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Price {
  /** USD per million input tokens. */
  inputPerMTok: number;
  /** USD per million output tokens. */
  outputPerMTok: number;
}

export type PriceTable = Readonly<Record<string, Price>>;

export interface BudgetCaps {
  dailyUsd: number;
  totalUsd: number;
  matchUsd: number;
}

type Env = Record<string, string | undefined>;

export function budgetCapsFromEnv(env: Env): { ok: true; caps: BudgetCaps } | { ok: false; reason: string } {
  const read = (name: string) => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") return { name, error: `${name} is not set` };
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return { name, error: `${name} must be a positive number of USD` };
    return { name, value };
  };
  const fields = [read("ARENA_LEAGUE_DAILY_BUDGET"), read("ARENA_LEAGUE_TOTAL_BUDGET"), read("ARENA_LEAGUE_MATCH_BUDGET")];
  const errors = fields.filter((f) => "error" in f).map((f) => (f as { error: string }).error);
  if (errors.length) return { ok: false, reason: `Live league runs need budget caps: ${errors.join("; ")}.` };
  const [daily, total, match] = fields.map((f) => (f as { value: number }).value);
  return { ok: true, caps: { dailyUsd: daily, totalUsd: total, matchUsd: match } };
}

export function priceIsKnown(price: Price | undefined): price is Price {
  return (
    !!price &&
    Number.isFinite(price.inputPerMTok) &&
    Number.isFinite(price.outputPerMTok) &&
    price.inputPerMTok >= 0 &&
    price.outputPerMTok >= 0
  );
}

export const costUsd = (price: Price, inputTokens: number, outputTokens: number) =>
  (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;

/** Worst case for one decision: every attempt (first + retry) using the full input and output budget. */
export const worstCaseUsd = (price: Price, maxInputTokens: number, maxOutputTokens: number, attempts = 2) =>
  attempts * costUsd(price, maxInputTokens, maxOutputTokens);

// ---------- ledger ----------

export type LedgerStatus = "reserved" | "reconciled" | "released";

export interface LedgerEntry {
  id: string;
  matchId: string;
  modelId: string;
  /** UTC day the reservation was made, YYYY-MM-DD. */
  day: string;
  reservedUsd: number;
  actualUsd: number | null;
  status: LedgerStatus;
  createdAt: string;
  /** True when the reconciled cost exceeded the reservation (a provider billed beyond its stated cap). */
  overrun?: boolean;
}

export interface LedgerData {
  version: 1;
  entries: LedgerEntry[];
}

export interface LedgerStore {
  read(): LedgerData;
  write(data: LedgerData): void;
}

const emptyLedger = (): LedgerData => ({ version: 1, entries: [] });

export function memoryLedger(initial: LedgerData = emptyLedger()): LedgerStore {
  let data: LedgerData = structuredClone(initial);
  return {
    read: () => structuredClone(data),
    write: (next) => {
      data = structuredClone(next);
    },
  };
}

/** Default ledger location. Holds real spend once live runs happen: keep it out of version control. */
export const DEFAULT_LEDGER_PATH = "lib/arena/league/ledger.json";

/** JSON file ledger. Writes go to a temp file first and are renamed into place, so a crash never leaves half a file. */
export function fileLedger(path: string = DEFAULT_LEDGER_PATH): LedgerStore {
  return {
    read() {
      if (!existsSync(path)) return emptyLedger();
      const data = JSON.parse(readFileSync(path, "utf8")) as LedgerData;
      if (data.version !== 1 || !Array.isArray(data.entries)) throw new Error(`Unrecognized ledger file: ${path}`);
      return data;
    },
    write(data) {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
      renameSync(tmp, path);
    },
  };
}

// ---------- guard ----------

/** What an entry currently commits against the caps. */
const committed = (entry: LedgerEntry) =>
  entry.status === "released" ? 0 : entry.status === "reconciled" ? (entry.actualUsd ?? entry.reservedUsd) : entry.reservedUsd;

export interface ReserveRequest {
  matchId: string;
  modelId: string;
  maxInputTokens: number;
  maxOutputTokens: number;
  /** Attempts the reservation must cover (1 + the one retry). */
  attempts?: number;
}

export type ReserveResult = { ok: true; reservationId: string; reservedUsd: number } | { ok: false; reason: string };

export interface SpendSummary {
  day: string;
  dayUsd: number;
  totalUsd: number;
  matchUsd?: number;
}

export interface BudgetGuard {
  reserve(request: ReserveRequest): ReserveResult;
  /** Record the actual usage of every attempt. `null` usage (unknown, e.g. a timeout) keeps the full reservation. */
  reconcile(reservationId: string, usage: { inputTokens: number; outputTokens: number }[] | null): number;
  release(reservationId: string): void;
  spend(matchId?: string): SpendSummary;
}

export interface BudgetGuardOptions {
  prices: PriceTable;
  caps: BudgetCaps;
  ledger: LedgerStore;
  now?: () => Date;
}

const EPSILON = 1e-9;

export function createBudgetGuard(options: BudgetGuardOptions): BudgetGuard {
  const now = options.now ?? (() => new Date());
  const { caps, ledger, prices } = options;
  let counter = 0;

  const totals = (data: LedgerData, day: string, matchId?: string) => {
    let dayUsd = 0;
    let totalUsd = 0;
    let matchUsd = 0;
    for (const entry of data.entries) {
      const amount = committed(entry);
      totalUsd += amount;
      if (entry.day === day) dayUsd += amount;
      if (matchId !== undefined && entry.matchId === matchId) matchUsd += amount;
    }
    return { dayUsd, totalUsd, matchUsd };
  };

  const find = (data: LedgerData, id: string) => {
    const entry = data.entries.find((e) => e.id === id);
    if (!entry) throw new Error(`Unknown budget reservation: ${id}`);
    return entry;
  };

  return {
    reserve(request) {
      const price = prices[request.modelId];
      if (!priceIsKnown(price)) return { ok: false, reason: `No price is configured for model ${request.modelId}; refusing to spend.` };
      if (!(request.maxInputTokens > 0) || !(request.maxOutputTokens > 0)) return { ok: false, reason: "Token bounds must be positive." };
      const reservedUsd = worstCaseUsd(price, request.maxInputTokens, request.maxOutputTokens, request.attempts ?? 2);
      const at = now();
      const day = at.toISOString().slice(0, 10);
      const data = ledger.read();
      const t = totals(data, day, request.matchId);
      if (t.matchUsd + reservedUsd > caps.matchUsd + EPSILON) {
        return { ok: false, reason: `Per-match budget: $${t.matchUsd.toFixed(4)} + $${reservedUsd.toFixed(4)} would exceed $${caps.matchUsd}.` };
      }
      if (t.dayUsd + reservedUsd > caps.dailyUsd + EPSILON) {
        return { ok: false, reason: `Daily budget: $${t.dayUsd.toFixed(4)} + $${reservedUsd.toFixed(4)} would exceed $${caps.dailyUsd}.` };
      }
      if (t.totalUsd + reservedUsd > caps.totalUsd + EPSILON) {
        return { ok: false, reason: `Total budget: $${t.totalUsd.toFixed(4)} + $${reservedUsd.toFixed(4)} would exceed $${caps.totalUsd}.` };
      }
      counter++;
      const reservationId = `${at.toISOString()}#${data.entries.length}#${counter}`;
      data.entries.push({
        id: reservationId,
        matchId: request.matchId,
        modelId: request.modelId,
        day,
        reservedUsd,
        actualUsd: null,
        status: "reserved",
        createdAt: at.toISOString(),
      });
      ledger.write(data);
      return { ok: true, reservationId, reservedUsd };
    },

    reconcile(reservationId, usage) {
      const data = ledger.read();
      const entry = find(data, reservationId);
      if (entry.status !== "reserved") throw new Error(`Reservation ${reservationId} is already ${entry.status}`);
      const price = prices[entry.modelId];
      let actual = entry.reservedUsd;
      if (usage && priceIsKnown(price)) {
        actual = usage.reduce((sum, u) => sum + costUsd(price, u.inputTokens, u.outputTokens), 0);
      }
      entry.actualUsd = actual;
      entry.status = "reconciled";
      if (actual > entry.reservedUsd + EPSILON) entry.overrun = true;
      ledger.write(data);
      return actual;
    },

    release(reservationId) {
      const data = ledger.read();
      const entry = find(data, reservationId);
      if (entry.status !== "reserved") throw new Error(`Reservation ${reservationId} is already ${entry.status}`);
      entry.status = "released";
      ledger.write(data);
    },

    spend(matchId) {
      const day = now().toISOString().slice(0, 10);
      const t = totals(ledger.read(), day, matchId);
      return { day, dayUsd: t.dayUsd, totalUsd: t.totalUsd, ...(matchId !== undefined ? { matchUsd: t.matchUsd } : {}) };
    },
  };
}
