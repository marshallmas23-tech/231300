/**
 * Parses the assistant's structured reply into labelled, highlight-bearing
 * segments, validating everything against the actual chart so highlights
 * always land on real candles/prices.
 */
import type {
  Analysis,
  Candle,
  Highlight,
  ScreenInstrument,
  Segment,
  SegmentSection,
  SegmentSource,
} from "./types";

const SECTIONS: SegmentSection[] = ["context", "levels", "entries", "invalidation", "observations"];
const SOURCES: SegmentSource[] = ["screen", "feed", "interpretation"];
const TAG_RE = /\[(?:POINT|RECT|SCRIBBLE|OFFER|HIGHLIGHT|SHAPE)[^\]]*\]/g;

export interface ParseContext {
  candles: readonly Candle[];
  intervalMs: number;
  /** False when the feed is unavailable/stale/mismatched. */
  feedUsable: boolean;
  /** False when no screenshot of the user's app was attached (default true). */
  screenshotAttached?: boolean;
}

export function extractJson(text: string): unknown | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], text];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.indexOf("{");
    const end = c.lastIndexOf("}");
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(c.slice(start, end + 1));
    } catch {
      /* try next */
    }
  }
  return null;
}

export function parseAnalysis(text: string, ctx: ParseContext): Analysis {
  const json = extractJson(text) as Record<string, unknown> | null;
  const rawSegs = json && Array.isArray(json.segments) ? (json.segments as unknown[]) : null;
  if (!rawSegs || rawSegs.length === 0) {
    return { segments: fallbackSegments(text), screenInstrument: null, fallback: true };
  }
  const segments: Segment[] = [];
  rawSegs.forEach((r, i) => {
    if (!r || typeof r !== "object") return;
    const o = r as Record<string, unknown>;
    const textVal = cleanText(String(o.text ?? ""));
    if (!textVal) return;
    const section = SECTIONS.includes(o.section as SegmentSection) ? (o.section as SegmentSection) : "observations";
    let source: SegmentSource = SOURCES.includes(o.source as SegmentSource)
      ? (o.source as SegmentSource)
      : "interpretation";
    let downgraded = false;
    if (source === "feed" && !ctx.feedUsable) {
      source = "interpretation";
      downgraded = true;
    }
    if (source === "screen" && ctx.screenshotAttached === false) {
      source = "interpretation";
      downgraded = true;
    }
    const highlight = validateHighlight(o.highlight, ctx);
    segments.push({ id: `seg-${i}`, text: textVal, source, section, highlight, downgraded });
  });
  if (segments.length === 0) {
    return { segments: fallbackSegments(text), screenInstrument: null, fallback: true };
  }
  return { segments, screenInstrument: parseScreenInstrument(json?.screen_instrument), fallback: false };
}

function parseScreenInstrument(v: unknown): ScreenInstrument | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  const n = (x: unknown) => {
    const v = typeof x === "string" ? Number(x.replace(/[$,\s]/g, "")) : typeof x === "number" ? x : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const out = { exchange: s(o.exchange), symbol: s(o.symbol), timeframe: s(o.timeframe) ?? (typeof o.timeframe === "number" ? String(o.timeframe) : null), price: n(o.price) ?? undefined };
  return out.exchange || out.symbol || out.timeframe || out.price ? out : null;
}

export function validateHighlight(v: unknown, ctx: ParseContext): Highlight | undefined {
  if (!v || typeof v !== "object" || ctx.candles.length === 0) return undefined;
  const o = v as Record<string, unknown>;
  const label = typeof o.label === "string" ? o.label.slice(0, 60) : undefined;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of ctx.candles) {
    lo = Math.min(lo, c.low);
    hi = Math.max(hi, c.high);
  }
  const pad = (hi - lo) * 0.5 || Math.abs(hi) * 0.01;
  const inScale = (p: number) => Number.isFinite(p) && p >= lo - pad && p <= hi + pad;

  if (o.kind === "candle") {
    const t = snapTime(Number(o.time), ctx);
    return t == null ? undefined : { kind: "candle", time: t, label };
  }
  if (o.kind === "level") {
    const price = Number(o.price);
    return inScale(price) ? { kind: "level", price, label } : undefined;
  }
  if (o.kind === "zone") {
    let low = Number(o.low);
    let high = Number(o.high);
    if (!inScale(low) || !inScale(high)) return undefined;
    if (low > high) [low, high] = [high, low];
    const from = o.from_time ?? o.fromTime;
    const to = o.to_time ?? o.toTime;
    const fromTime = from == null ? undefined : snapTime(Number(from), ctx) ?? undefined;
    const toTime = to == null ? undefined : snapTime(Number(to), ctx) ?? undefined;
    return { kind: "zone", low, high, fromTime, toTime, label };
  }
  return undefined;
}

/** Snap a timestamp (ms, or seconds if it looks like seconds) to the containing candle. */
export function snapTime(t: number, ctx: ParseContext): number | null {
  if (!Number.isFinite(t)) return null;
  if (t < 1e11) t *= 1000; // seconds → ms
  const first = ctx.candles[0].time;
  const last = ctx.candles[ctx.candles.length - 1].time;
  if (t < first - ctx.intervalMs || t > last + ctx.intervalMs) return null;
  let best = ctx.candles[0].time;
  for (const c of ctx.candles) {
    if (c.time <= t) best = c.time;
    else break;
  }
  return best;
}

function cleanText(s: string): string {
  return s.replace(TAG_RE, "").replace(/\s+/g, " ").trim().slice(0, 400);
}

/** Unstructured reply: speak it sentence by sentence, labelled as interpretation. */
export function fallbackSegments(text: string): Segment[] {
  const clean = cleanText(text.replace(/```[\s\S]*?```/g, " ").replace(/[#*_`>]/g, " "));
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  const segs: Segment[] = [];
  let buf = "";
  for (const s of sentences) {
    buf = buf ? `${buf} ${s.trim()}` : s.trim();
    if (buf.length > 120) {
      segs.push({ id: `seg-${segs.length}`, text: buf, source: "interpretation", section: "observations" });
      buf = "";
    }
  }
  if (buf) segs.push({ id: `seg-${segs.length}`, text: buf, source: "interpretation", section: "observations" });
  return segs.slice(0, 12);
}
