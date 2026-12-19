/**
 * Which data may answer a question, in priority order:
 *
 *   1. Connected broker (IBKR connector) — only when its symbol matches the
 *      chart on the user's screen.
 *   2. The user's own trading screen (screenshot read by the vision model).
 *   3. ADA Trader's own chart (Coinbase) — only when symbol, exchange,
 *      timeframe AND price all match the user's screen.
 *
 * When a match can't be confirmed, ADA says so in plain words and explains
 * what data it can see. A five-minute AAPL chart is never answered with a
 * one-minute Coinbase chart.
 */
import { normalizeExchange, tickerOf } from "./instrument";

export { tickerOf };

/** What a chart shows: market, exchange, candle size and last price. */
export interface ChartIdentity {
  exchange?: string | null;
  symbol?: string | null;
  /** Candle size in seconds. */
  intervalSec?: number | null;
  price?: number | null;
}

/** What ADA last read off the user's screen, and when. */
export interface ScreenView extends ChartIdentity {
  at: number;
}

export type CheckState = "matched" | "mismatch" | "unverified";

export interface SourceCheck {
  state: CheckState;
  /** Things that were read on both sides and differ. */
  problems: string[];
  /** Things that couldn't be read, so they couldn't be checked. */
  missing: string[];
}

/** A screen reading older than this no longer counts as "what's on screen". */
export const SCREEN_VIEW_MAX_AGE_MS = 3 * 60_000;
/** Prices further apart than this are different data, not feed lag. */
export const PRICE_TOLERANCE = 0.01;

/** "5m", "5", "5 min", "1H", "4 hours", "D", "1D", "Daily", "1W" → seconds. */
export function parseTimeframe(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "");
  if (!s) return null;
  const named: Record<string, number> = { daily: 86_400, day: 86_400, d: 86_400, weekly: 604_800, week: 604_800, w: 604_800, hourly: 3_600, h: 3_600 };
  if (named[s]) return named[s];
  const m = s.match(/^(\d+(?:\.\d+)?)(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|week|weeks)?$/);
  const m2 = m ?? s.match(/^(s|m|h|d|w)(\d+)$/)?.slice(0, 3).reverse();
  if (!m2) return null;
  const n = Number(m ? m[1] : m2[0]);
  const unit = (m ? m[2] : m2[1]) ?? "m"; // TradingView: a bare number means minutes
  if (!Number.isFinite(n) || n <= 0) return null;
  const mult = unit.startsWith("s") ? 1 : unit.startsWith("h") ? 3_600 : unit.startsWith("d") ? 86_400 : unit.startsWith("w") ? 604_800 : 60;
  return Math.round(n * mult);
}

/**
 * Compare the user's screen with one data source.
 * `kind: "broker"` skips the exchange (IBKR routes everywhere) and timeframe
 * (broker data is one-minute bars that can be combined into any size).
 */
export function compareChart(
  screen: ScreenView | null,
  data: ChartIdentity,
  kind: "broker" | "ada",
  now = Date.now(),
): SourceCheck {
  if (!screen || now - screen.at > SCREEN_VIEW_MAX_AGE_MS) {
    return { state: "unverified", problems: [], missing: ["screen"] };
  }
  const problems: string[] = [];
  const missing: string[] = [];

  const ss = tickerOf(screen.symbol);
  const ds = tickerOf(data.symbol);
  if (!ss) missing.push("market");
  else if (ds && ss !== ds) problems.push("market");

  if (kind === "ada") {
    const sx = normalizeExchange(screen.exchange);
    const dx = normalizeExchange(data.exchange);
    if (!sx) missing.push("exchange");
    else if (dx && sx !== dx) problems.push("exchange");

    const st = screen.intervalSec ?? null;
    const dt = data.intervalSec ?? null;
    if (!st) missing.push("timeframe");
    else if (dt && st !== dt) problems.push("timeframe");
  }

  const sp = screen.price ?? null;
  const dp = data.price ?? null;
  if (!problems.includes("market")) {
    if (sp == null || !(sp > 0)) missing.push("price");
    else if (dp != null && dp > 0 && Math.abs(sp - dp) / dp > PRICE_TOLERANCE) problems.push("price");
  }

  return { state: problems.length ? "mismatch" : missing.length ? "unverified" : "matched", problems, missing };
}

/** "1-minute", "4-hour", "1-day". */
export function frameWords(sec: number | null | undefined): string | null {
  if (!sec) return null;
  if (sec % 86_400 === 0) return `${sec / 86_400}-day`;
  if (sec % 3_600 === 0) return `${sec / 3_600}-hour`;
  if (sec % 60 === 0) return `${sec / 60}-minute`;
  return `${sec}-second`;
}

const EXCHANGE_NAMES: Record<string, string> = { coinbase: "Coinbase", ibkr: "IBKR", cme: "CME", okx: "OKX", binanceus: "Binance.US" };

/** "AAPL, 5-minute candles, IBKR" — whatever parts are known. */
export function describeChart(c: ChartIdentity | null | undefined): string {
  if (!c) return "an unknown chart";
  const sym = tickerOf(c.symbol) ?? c.symbol ?? "an unknown market";
  const frame = frameWords(c.intervalSec);
  const ex = normalizeExchange(c.exchange);
  const exName = ex ? EXCHANGE_NAMES[ex] ?? ex[0].toUpperCase() + ex.slice(1) : null;
  return [sym, frame ? `${frame} candles` : null, exName ? `from ${exName}` : null].filter(Boolean).join(", ");
}

const WORDS: Record<string, string> = { market: "market", exchange: "exchange", timeframe: "candle size", price: "price", screen: "screen" };

function list(items: string[]): string {
  const w = items.map((i) => WORDS[i] ?? i);
  return w.length <= 1 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}

/** Plain-language explanation of why ADA's chart can or can't be used. */
export function adaNote(screen: ScreenView | null, ada: ChartIdentity, check: SourceCheck): string | null {
  if (check.state === "matched") return null;
  const mine = describeChart(ada);
  if (check.state === "mismatch") {
    return `Your screen shows ${describeChart(screen)}. ADA's chart is ${mine}. The ${list(check.problems)} ${check.problems.length > 1 ? "don't" : "doesn't"} match, so I won't use ADA's chart for this.`;
  }
  if (check.missing.includes("screen")) {
    return `I haven't seen your trading screen lately, so I can't confirm it matches ADA's chart (${mine}).`;
  }
  return `I couldn't read the ${list(check.missing)} on your screen, so I can't confirm it matches ADA's chart (${mine}).`;
}

export interface SourcePlan {
  /** Where the answer should come from. */
  primary: "broker" | "screen" | "ada" | "none";
  useBroker: boolean;
  useAda: boolean;
  /** Spoken first when the answer can't use verified data. */
  note: string | null;
}

/** Apply the priority order: broker → screen → ADA chart. */
export function planSources(p: {
  screen: ScreenView | null;
  ada: ChartIdentity;
  broker: ChartIdentity | null;
  screenshot: boolean;
  now?: number;
}): SourcePlan & { adaCheck: SourceCheck; brokerCheck: SourceCheck | null } {
  const now = p.now ?? Date.now();
  const adaCheck = compareChart(p.screen, p.ada, "ada", now);
  const brokerCheck = p.broker ? compareChart(p.screen, p.broker, "broker", now) : null;
  const useBroker = brokerCheck?.state === "matched";
  const useAda = adaCheck.state === "matched";
  const primary = useBroker ? "broker" : p.screenshot ? "screen" : useAda ? "ada" : "none";
  let note: string | null = null;
  if (!useBroker && !useAda) {
    const base = adaNote(p.screen, p.ada, adaCheck);
    note = p.screenshot
      ? `${base} I'll answer from what I can see on your screen.`
      : `${base} I can't see your screen right now either, so I can't give a checked answer.`;
    if (p.broker && brokerCheck?.state === "mismatch") {
      note = `Your broker data is for ${describeChart(p.broker)}, which isn't the chart on your screen. ${note}`;
    }
  }
  return { primary, useBroker, useAda, note, adaCheck, brokerCheck };
}
