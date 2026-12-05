/**
 * Builds the analysis prompt sent with the user's question (plus a screenshot
 * of their own trading app) to the configured AI provider.
 *
 * The response contract is JSON so each spoken sentence carries its source
 * label and an optional chart highlight that 88 Trader can draw exactly.
 */
import type { Candle, Instrument, Level, MatchResult, PriceVolume } from "./types";
import type { PressureReading } from "./pressure";
import { describePressure } from "./pressure";

export interface PromptInput {
  question: string;
  instrument: Instrument;
  intervalSec: number;
  candles: readonly Candle[];
  levels: readonly Level[];
  /** Whether a screenshot of the user's trading app is attached. */
  hasScreenshot: boolean;
  feed: {
    usable: boolean;
    statusText: string;
    match: MatchResult;
    pressure: PressureReading | null;
    vap: readonly PriceVolume[];
  };
  /** Max candles to include (default 60). */
  maxCandles?: number;
}

export const RESPONSE_SCHEMA = `{
  "screen_instrument": { "exchange": string|null, "symbol": string|null, "timeframe": string|null },
  "segments": [
    {
      "section": "context" | "levels" | "entries" | "invalidation" | "observations",
      "source": "screen" | "feed" | "interpretation",
      "text": string,
      "highlight": null
        | { "kind": "candle", "time": <candle t from CANDLES>, "label": string }
        | { "kind": "level", "price": number, "label": string }
        | { "kind": "zone", "low": number, "high": number, "from_time": <t>|null, "to_time": <t>|null, "label": string }
    }
  ]
}`;

export function buildAnalysisPrompt(p: PromptInput): string {
  const max = p.maxCandles ?? 60;
  const candles = p.candles.slice(-max);
  const rows = candles
    .map(
      (c) =>
        `${c.time},${c.open},${c.high},${c.low},${c.close},${round(c.volume)},${round(c.buyVolume)},${round(c.sellVolume)}`,
    )
    .join("\n");
  const levels = p.levels.map((l) => `${l.price} (${l.kind}, ${l.touches} touches)`).join("\n") || "(none)";

  let feedBlock: string;
  if (p.feed.usable && p.feed.pressure) {
    const d = describePressure(p.feed.pressure, p.instrument.symbol);
    const last = p.candles[p.candles.length - 1]?.close ?? 0;
    const near = [...p.feed.vap]
      .filter((v) => !last || Math.abs(v.price - last) / last < 0.01)
      .sort((a, b) => b.buy + b.sell - (a.buy + a.sell))
      .slice(0, 8)
      .map((v) => `${v.price}: buy ${round(v.buy)} / sell ${round(v.sell)}`)
      .join("\n");
    feedBlock = [
      `Feed: ${p.feed.statusText}. Chart match: ${p.feed.match.state} — ${p.feed.match.reason}`,
      `Pressure (status ${p.feed.pressure.status}): ${d.measurement}`,
      `Volume at price near last price (aggressor split):\n${near || "(no trades yet)"}`,
    ].join("\n");
  } else {
    feedBlock = `NO USABLE FEED — ${p.feed.statusText}. ${p.feed.match.reason} Do NOT use source "feed" and do not cite buy/sell volume figures.`;
  }

  return `You are 88 Trader, an analysis-only market explainer inside ClickyX. The user is looking at their own trading app (${
    p.hasScreenshot ? "a screenshot is attached" : "no screenshot is available — rely on the data below"
  }). 88 Trader also shows its own chart of ${p.instrument.exchange} ${p.instrument.symbol} (${p.intervalSec}s candles); you highlight things on THAT chart using the exact candle times and prices below.

USER QUESTION: ${p.question}

Answer by voice-friendly segments. Cover, in order: what's happening now (context), levels to watch, potential entry scenarios (always conditional, e.g. "if price reclaims X…"), what would invalidate each scenario, and practical observations.

STRICT RULES
- Analysis only. Never tell the user to buy or sell now, never give position sizes or leverage, never place, modify or suggest placing orders. Describe scenarios and their invalidation.
- Label every segment's source honestly:
  • "screen" = something visibly shown in the user's trading app screenshot${p.hasScreenshot ? "" : ' (NO screenshot this time — do not use "screen")'}.
  • "feed" = a number taken from the FEED MEASUREMENTS block below, quoted accurately.
  • "interpretation" = your reading; phrase it as a possibility ("one possible reading is…"), never as certainty.
- When explaining aggressive buying with flat price, present both measurements and say seller absorption is ONE possible interpretation.
- Use highlights generously so the chart follows your voice: candle times must be a t value from CANDLES; prices must be on the chart's scale.
- Each segment's text: 1–2 short spoken sentences, under 35 words, no markdown, no bracket tags like [POINT].
- 6–12 segments. Report the exchange/symbol/timeframe you can read on the user's screen in "screen_instrument" (null if unreadable).
- Reply with ONLY a JSON object matching this schema, nothing else:
${RESPONSE_SCHEMA}

CANDLES (t=open time epoch ms,o,h,l,c,volume,buyVol,sellVol; buy/sell are feed-measured and 0 where the feed has no data):
${rows || "(no candles loaded)"}

CANDIDATE LEVELS (computed from the candles):
${levels}

FEED MEASUREMENTS:
${feedBlock}`;
}

function round(v: number): number {
  return Number(v.toFixed(v >= 100 ? 1 : 4));
}
