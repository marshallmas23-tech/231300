/**
 * Builds the analysis prompt sent with the user's question (plus a screenshot
 * of their own trading app) to the configured AI provider.
 *
 * The response contract is JSON so each spoken sentence carries its source
 * label and an optional chart highlight that ADA Trader can draw exactly.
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
  chartOnly?: boolean;
  feed: {
    usable: boolean;
    statusText: string;
    match: MatchResult;
    pressure: PressureReading | null;
    vap: readonly PriceVolume[];
  };
  /** IBKR connector data, when the connector is running. */
  broker?: { symbol: string; candles: readonly Candle[] } | null;
  /** Max candles to include (default 60). */
  maxCandles?: number;
}

export const RESPONSE_SCHEMA = `{
  "screen_instrument": { "exchange": string|null, "symbol": string|null, "timeframe": string|null, "price": number|null },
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
        `${c.time},${c.open},${c.high},${c.low},${c.close},${round(c.volume)},${round(p.chartOnly ? 0 : c.buyVolume)},${round(p.chartOnly ? 0 : c.sellVolume)}`,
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

  const lastClose = p.candles[p.candles.length - 1]?.close;
  const brokerRows = (p.broker?.candles ?? []).slice(-max).map((c) => `${c.time},${c.open},${c.high},${c.low},${c.close},${round(c.volume)}`).join("\n");
  return `You are ADA Trader, an analysis-only market explainer inside ClickyX. The user is looking at their own trading app (${
    p.hasScreenshot ? "a screenshot is attached" : "no screenshot is available — rely on the data below"
  }).
ADA CHART: ${p.instrument.exchange} ${p.instrument.symbol}, ${p.intervalSec}-second candles, last price ${lastClose ?? "unknown"}. ADA Trader shows this chart; you highlight things on it using the exact candle times and prices below.
${p.broker ? `BROKER DATA: IBKR ${p.broker.symbol}, 1-minute candles (combine them for larger candle sizes).` : "BROKER DATA: none (no broker connected)."}

DATA PRIORITY — follow exactly:
1. BROKER DATA, only if its symbol is the market on the user's screen.
2. The user's screenshot.
3. ADA CHART data and highlights, only if the market, exchange, candle size AND price on the user's screen all match ADA CHART.
If the screen shows a different market, exchange or candle size than ADA CHART (for example AAPL 5-minute on IBKR vs BTC-USD 1-minute on Coinbase), never describe ADA CHART candles, levels or trades as the user's chart, and use no highlights. If you can't tell what the screen shows, say so plainly and explain what data you can see.

USER QUESTION: ${p.question}

Answer by voice-friendly segments. Cover, in order: what's happening now (context), levels to watch, potential entry scenarios (always conditional, e.g. "if price reclaims X…"), what would invalidate each scenario, and practical observations.

STRICT RULES
- Analysis only. Never tell the user to buy or sell now, never give position sizes or leverage, never place, modify or suggest placing orders. Describe scenarios and their invalidation.
- Label every segment's source honestly:
  • "screen" = something visibly shown in the user's trading app screenshot${p.hasScreenshot ? "" : ' (NO screenshot this time — do not use "screen")'}.
  • "feed" = a number taken from the FEED MEASUREMENTS block below, quoted accurately.
  • "interpretation" = your reading; phrase it as a possibility ("one possible reason is…"), never as certainty.
- When buyers are pushing hard but the price is flat, give both numbers and say sellers quietly absorbing the buying is ONE possible reason, not the only one.
- Use highlights generously so the chart follows your voice: candle times must be a t value from CANDLES; prices must be on the chart's scale.
${p.chartOnly ? "- Analyze only the selected ADA Trader chart. Explain the trend from the actual candles, and mark the clearest support and resistance as level or zone highlights. Use candidate levels or actual candle highs and lows as anchors. Include a conditional setup if the data supports one. Say when the candles don't support a clear level or trend. Return null for screen_instrument." : ""}
- PLAIN LANGUAGE: write for an average American adult at a 6th–8th grade reading level. Use short sentences (about 15 words or fewer) and everyday words. Say "buyers pushed the price up" instead of "aggressive buy-side flow". Avoid jargon such as liquidity, bps, VWAP, confluence, order flow, invalidation, absorption, delta or R:R. If a trading word is truly needed (support, resistance, candle, breakout, absorption), explain it in a few simple words the first time, e.g. "support, a price where buyers stepped in before". Write prices like "$97,250". Say "a possible setup" or "one idea", never "you should".
- Each segment's text: 1–2 short spoken sentences, under 30 words, no markdown, no bracket tags like [POINT].
- Highlight labels: 1–3 plain words, e.g. "Price floor", "Price ceiling", "Big drop", "Now".
- 6–12 segments. Report the exchange, symbol, candle size (timeframe, e.g. "5m", "1h", "1D") and last price you can read on the user's screen in "screen_instrument" (null for anything unreadable).
- Reply with ONLY a JSON object matching this schema, nothing else:
${RESPONSE_SCHEMA}

CANDLES (t=open time epoch ms,o,h,l,c,volume,buyVol,sellVol; buy/sell are feed-measured and 0 where the feed has no data):
${rows || "(no candles loaded)"}

CANDIDATE LEVELS (computed from the candles):
${levels}

FEED MEASUREMENTS:
${feedBlock}${p.broker ? `

BROKER CANDLES (IBKR ${p.broker.symbol}, t,o,h,l,c,volume):
${brokerRows || "(no candles)"}` : ""}`;
}

function round(v: number): number {
  return Number(v.toFixed(v >= 100 ? 1 : 4));
}
