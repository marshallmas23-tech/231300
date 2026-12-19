import { describe, it, expect } from "vitest";
import { matchInstrument, normalizeExchange, normalizeSymbol } from "./instrument";
import {
  CoinbaseTradeFeed,
  aggressorFromMakerSide,
  candlesUrl,
  parseCoinbaseCandles,
  parseCoinbaseMessage,
  subscribeMessage,
  type SocketLike,
} from "./coinbase";
import { TradeTape, mergeTradesIntoCandles, niceStep, volumeAtPrice } from "./tape";
import { computeLevels, momentumRibbon } from "./levels";
import { mockTrader88Analysis } from "./mockAnalysis";
import { buildAnalysisPrompt } from "./prompt";
import { parseAnalysis, snapTime } from "./response";
import { collectEvidence, replayFrame } from "./evidence";
import { estimateSpeechMs, speakSegments } from "./speech";
import { ScreenTracker, toDataUrl } from "./screenTracker";

it("shows momentum after warm-up and keeps earlier values fixed on reversal", () => {
  const bars = Array.from({ length: 21 }, (_, i) => ({
    time: i * 60000, open: i + 1, high: i + 1, low: i + 1, close: i + 1,
    buyVolume: 0, sellVolume: 0, volume: 0,
  }));
  const initial = momentumRibbon(bars);
  expect(initial.slice(0, 20).every(point => point.direction === 0)).toBe(true);
  expect(initial[20].direction).toBe(1);
  const reversed = momentumRibbon([...bars, ...bars.slice().reverse()]);
  expect(reversed.slice(0, 21)).toEqual(initial);
  expect(reversed.at(-1)?.direction).toBe(-1);
});

it("labels native JPEG captures correctly for vision providers", () => {
  expect(toDataUrl("/9j/4A==")).toBe("data:image/jpeg;base64,/9j/4A==");
});
import { DEFAULT_TRADER88_SETTINGS, loadTrader88Settings, saveTrader88Settings, TRADER88_STORAGE_KEY } from "./settings";
import { explainPressure } from "./shift";
import { computePressure } from "./pressure";
import type { Candle, Segment, Trade } from "./types";

const MIN = 60_000;
function candles(n: number, start = 97000): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const o = start + Math.sin(i / 2) * 40;
    const c = start + Math.sin((i + 1) / 2) * 40;
    return {
      time: 1_699_999_980_000 + i * MIN, // minute-aligned
      open: o,
      close: c,
      high: Math.max(o, c) + 10,
      low: Math.min(o, c) - 10,
      volume: 5,
      buyVolume: 0,
      sellVolume: 0,
    };
  });
}
const t = (id: number, time: number, price: number, size: number, side: "buy" | "sell"): Trade => ({
  id: String(id),
  time,
  price,
  size,
  side,
});

describe("instrument matching", () => {
  it("normalizes common symbol spellings", () => {
    expect(normalizeSymbol("COINBASE:BTCUSD")).toBe("BTC-USD");
    expect(normalizeSymbol("btc/usd")).toBe("BTC-USD");
    expect(normalizeSymbol("XBTUSD")).toBe("BTC-USD");
    expect(normalizeSymbol("ETHUSDT")).toBe("ETH-USDT");
    expect(normalizeSymbol("BTCUSDT.P")).toBe("BTC-USDT-PERP");
    expect(normalizeSymbol("???")).toBeNull();
    expect(normalizeExchange("Coinbase Advanced")).toBe("coinbase");
  });

  it("classifies matched / unverified / mismatch", () => {
    const feed = { exchange: "coinbase", symbol: "BTC-USD" };
    expect(matchInstrument(feed, { exchange: "COINBASE", symbol: "BTCUSD" }).state).toBe("matched");
    expect(matchInstrument(feed, { symbol: "BTC/USD" }).state).toBe("unverified");
    expect(matchInstrument(feed, null).state).toBe("unverified");
    expect(matchInstrument(feed, { exchange: "Binance", symbol: "BTCUSDT" }).state).toBe("mismatch");
    expect(matchInstrument(feed, { exchange: "Coinbase", symbol: "ETH-USD" }).state).toBe("mismatch");
    // A perpetual is never treated as the spot product.
    expect(matchInstrument(feed, { exchange: "Coinbase", symbol: "BTC-USD-PERP" }).state).toBe("mismatch");
  });
});

describe("coinbase adapter", () => {
  it("maps maker side to aggressor side", () => {
    expect(aggressorFromMakerSide("sell")).toBe("buy");
    expect(aggressorFromMakerSide("buy")).toBe("sell");
  });

  it("parses match messages with price, size, timestamp and aggressor", () => {
    const m = parseCoinbaseMessage(
      JSON.stringify({ type: "match", trade_id: 7, side: "sell", size: "0.5", price: "97000.10", product_id: "BTC-USD", time: "2026-12-04T15:00:00.000Z" }),
    );
    expect(m.kind).toBe("trade");
    if (m.kind === "trade") {
      expect(m.trade).toEqual({ id: "7", price: 97000.1, size: 0.5, time: Date.parse("2026-12-04T15:00:00.000Z"), side: "buy" });
    }
    expect(parseCoinbaseMessage("not json").kind).toBe("error");
    expect(parseCoinbaseMessage({ type: "ticker" }).kind).toBe("ignored");
    expect(JSON.parse(subscribeMessage("BTC-USD")).channels).toEqual(["matches", "heartbeat"]);
    expect(candlesUrl("BTC-USD", 60)).toBe("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60");
  });

  it("parses candles oldest-first", () => {
    const c = parseCoinbaseCandles([
      [120, 1, 3, 2, 2.5, 10],
      [60, 0.5, 2, 1, 1.5, 4],
    ]);
    expect(c.map((x) => x.time)).toEqual([60_000, 120_000]);
    expect(c[1]).toMatchObject({ open: 2, high: 3, low: 1, close: 2.5, volume: 10 });
  });

  it("feed subscribes, filters product, reports activity and reconnects", async () => {
    const sockets: FakeSocket[] = [];
    class FakeSocket implements SocketLike {
      sent: string[] = [];
      onopen: SocketLike["onopen"] = null;
      onmessage: SocketLike["onmessage"] = null;
      onerror: SocketLike["onerror"] = null;
      onclose: SocketLike["onclose"] = null;
      send(d: string) {
        this.sent.push(d);
      }
      close() {
        this.onclose?.({});
      }
    }
    const trades: Trade[] = [];
    const states: string[] = [];
    let activity = 0;
    const feed = new CoinbaseTradeFeed(
      {
        productId: "BTC-USD",
        reconnectBaseMs: 1,
        socketFactory: () => {
          const s = new FakeSocket();
          sockets.push(s);
          return s;
        },
      },
      { onTrade: (x) => trades.push(x), onActivity: () => activity++, onState: (s) => states.push(s) },
    );
    feed.start();
    sockets[0].onopen?.({});
    expect(sockets[0].sent[0]).toContain("BTC-USD");
    sockets[0].onmessage?.({ data: JSON.stringify({ type: "subscriptions", channels: [{ name: "matches", product_ids: ["BTC-USD"] }] }) });
    sockets[0].onmessage?.({ data: JSON.stringify({ type: "match", trade_id: 1, side: "buy", size: "1", price: "10", product_id: "BTC-USD", time: "2026-01-01T00:00:00Z" }) });
    sockets[0].onmessage?.({ data: JSON.stringify({ type: "match", trade_id: 2, side: "buy", size: "1", price: "10", product_id: "ETH-USD", time: "2026-01-01T00:00:00Z" }) });
    sockets[0].onmessage?.({ data: JSON.stringify({ type: "heartbeat", product_id: "BTC-USD", time: "2026-01-01T00:00:01Z" }) });
    expect(trades.length).toBe(1);
    expect(trades[0].side).toBe("sell");
    expect(activity).toBe(2);
    expect(states).toContain("live");
    sockets[0].onclose?.({}); // network drop
    await new Promise((r) => setTimeout(r, 20));
    expect(sockets.length).toBe(2);
    feed.stop();
    expect(states[states.length - 1]).toBe("off");
  });

  it("a feed stopped while its socket is still opening never delivers trades", () => {
    // Regression: React StrictMode / quick market switches stop a feed before
    // its socket opens. The old socket must not subscribe or push trades.
    type H = Pick<SocketLike, "onopen" | "onmessage" | "onerror" | "onclose">;
    const made: (SocketLike & { sent: string[]; handlers: () => H })[] = [];
    const trades: Trade[] = [];
    const feed = new CoinbaseTradeFeed(
      {
        productId: "BTC-USD",
        socketFactory: () => {
          const s = {
            sent: [] as string[],
            onopen: null, onmessage: null, onerror: null, onclose: null,
            send(d: string) { this.sent.push(d); },
            close() { /* real sockets close asynchronously */ },
            handlers() { return { onopen: this.onopen, onmessage: this.onmessage, onerror: this.onerror, onclose: this.onclose }; },
          } as SocketLike & { sent: string[]; handlers: () => H };
          made.push(s);
          return s;
        },
      },
      { onTrade: (x) => trades.push(x), onActivity: () => {}, onState: () => {} },
    );
    feed.start();
    const pending = made[0];
    const { onopen, onmessage } = { onopen: pending.onopen, onmessage: pending.onmessage };
    feed.stop();
    expect(pending.handlers()).toEqual({ onopen: null, onmessage: null, onerror: null, onclose: null });
    // Even if a captured handler fires late, it is ignored.
    onopen?.({});
    onmessage?.({ data: JSON.stringify({ type: "match", trade_id: 9, side: "buy", size: "1", price: "10", product_id: "BTC-USD", time: "2026-01-01T00:00:00Z" }) });
    expect(pending.sent).toEqual([]);
    expect(trades).toEqual([]);
  });
});

describe("trade tape and aggregation", () => {
  it("dedupes, orders and queries trades", () => {
    const tape = new TradeTape();
    tape.add(t(1, 1000, 10, 1, "buy"));
    tape.add(t(3, 3000, 12, 1, "sell"));
    tape.add(t(2, 2000, 11, 2, "buy"));
    expect(tape.add(t(2, 2000, 11, 2, "buy"))).toBe(false);
    expect(tape.all().map((x) => x.id)).toEqual(["1", "2", "3"]);
    expect(tape.between(1500, 3000).map((x) => x.id)).toEqual(["2"]);
    expect(tape.lastBefore(2000)?.id).toBe("1");
  });

  it("prunes by age", () => {
    const tape = new TradeTape({ maxAgeMs: 1000 });
    tape.add(t(1, 0, 1, 1, "buy"));
    tape.add(t(2, 5000, 1, 1, "buy"));
    expect(tape.size).toBe(1);
    expect(tape.add(t(1, 0, 1, 1, "buy"))).toBe(true); // id freed after prune (and re-pruned)
  });

  it("merges feed trades into candles (split on history, OHLC on live bars)", () => {
    const base = candles(3);
    const last = base[2];
    const trades = [
      t(1, base[0].time + 5, base[0].close, 1, "buy"),
      t(2, base[0].time + 6, base[0].close, 3, "sell"),
      t(3, last.time + MIN + 1, 99999, 2, "buy"),
      t(4, last.time + MIN + 2, 99990, 1, "sell"),
    ];
    const merged = mergeTradesIntoCandles(base, trades, MIN);
    expect(merged.length).toBe(4);
    expect(merged[0]).toMatchObject({ buyVolume: 1, sellVolume: 3, open: base[0].open, volume: base[0].volume });
    expect(merged[3]).toMatchObject({ open: 99999, high: 99999, low: 99990, close: 99990, volume: 3, buyVolume: 2, sellVolume: 1 });
  });

  it("buckets volume at price by aggressor", () => {
    const vap = volumeAtPrice([t(1, 0, 100.2, 1, "buy"), t(2, 0, 100.6, 2, "sell"), t(3, 0, 100.55, 1, "buy")], 0.5);
    expect(vap).toEqual([
      { price: 100, buy: 1, sell: 0 },
      { price: 100.5, buy: 1, sell: 2 },
    ]);
    expect(niceStep(97000, 97400, 40)).toBe(10);
  });
});

describe("levels", () => {
  it("finds range extremes and swings, sorted high→low", () => {
    const lv = computeLevels(candles(40).map((c) => ({ ...c, high: c.high + (c.high - 97000) * 8, low: c.low + (c.low - 97000) * 8 })));
    expect(lv.length).toBeGreaterThan(1);
    expect(lv[0].price).toBeGreaterThanOrEqual(lv[lv.length - 1].price);
    expect(lv.some((l) => l.kind === "range_high")).toBe(true);
    expect(lv.some((l) => l.kind === "range_low")).toBe(true);
  });
});

describe("prompt + response contract", () => {
  const cs = candles(30);
  const base = {
    question: "What's happening?",
    instrument: { exchange: "coinbase", symbol: "BTC-USD" },
    intervalSec: 60,
    candles: cs,
    levels: computeLevels(cs),
    hasScreenshot: true,
  };

  it("teaches from the selected practice chart without claiming to see another screen", () => {
    const prompt = buildAnalysisPrompt({
      ...base,
      question: "can you set a show me how to read the chart",
      instrument: { exchange: "coinbase", symbol: "ETH-USD" },
      feed: { usable: false, statusText: "off", match: { state: "unverified", reason: "" }, pressure: null, vap: [] },
    });
    const lesson = parseAnalysis(mockTrader88Analysis(prompt), { candles: cs, intervalMs: MIN, feedUsable: false, screenshotAttached: true });
    // The simulated screen is the practice chart itself — never another market.
    expect(lesson.screenInstrument).toMatchObject({ symbol: "ETH-USD" });
    expect(lesson.segments[0].highlight).toMatchObject({ kind: "candle", time: cs[28].time });
    expect(lesson.segments[2].text).toContain("wicks");
    expect(lesson.segments[3].highlight).toMatchObject({ kind: "candle", time: cs[29].time });
  });

  it("forbids orders and tells the model not to use feed source without a usable feed", () => {
    const p = buildAnalysisPrompt({
      ...base,
      feed: { usable: false, statusText: "stale", match: { state: "matched", reason: "" }, pressure: null, vap: [] },
    });
    expect(p).toMatch(/Analysis only/);
    expect(p).toMatch(/never place/i);
    expect(p).toMatch(/Do NOT use source "feed"/);
    expect(p).toContain(String(cs[29].time));
  });

  it("parses segments, validates highlights, downgrades unbacked feed claims and strips click tags", () => {
    const reply = "```json\n" + JSON.stringify({
      screen_instrument: { exchange: "Coinbase", symbol: "BTCUSD", timeframe: "1m" },
      segments: [
        { section: "context", source: "screen", text: "Price is pushing into the highs [POINT:10,10:x]", highlight: { kind: "candle", time: cs[10].time + 30_000 } },
        { section: "levels", source: "feed", text: "Buyers took 70%.", highlight: { kind: "level", price: cs[5].high } },
        { section: "entries", source: "interpretation", text: "If price reclaims the high, a long scenario opens.", highlight: { kind: "zone", low: cs[3].high, high: cs[3].low, from_time: Math.floor(cs[2].time / 1000), to_time: cs[6].time } },
        { section: "invalidation", source: "interpretation", text: "Off-chart level.", highlight: { kind: "level", price: 1 } },
        { section: "bogus", source: "made-up", text: "Unknown labels fall back safely." },
      ],
    }) + "\n```";
    const a = parseAnalysis(reply, { candles: cs, intervalMs: MIN, feedUsable: false });
    expect(a.fallback).toBe(false);
    expect(a.screenInstrument).toEqual({ exchange: "Coinbase", symbol: "BTCUSD", timeframe: "1m" });
    expect(a.segments[0].text).not.toContain("POINT");
    expect(a.segments[0].highlight).toEqual({ kind: "candle", time: cs[10].time, label: undefined });
    expect(a.segments[1].source).toBe("interpretation");
    expect(a.segments[1].downgraded).toBe(true);
    const zone = a.segments[2].highlight;
    expect(zone?.kind).toBe("zone");
    if (zone?.kind === "zone") {
      expect(zone.low).toBeLessThan(zone.high);
      expect(zone.fromTime).toBe(cs[2].time);
    }
    expect(a.segments[3].highlight).toBeUndefined();
    expect(a.segments[4]).toMatchObject({ section: "observations", source: "interpretation" });
  });

  it("re-labels screen claims when no screenshot was attached", () => {
    const reply = JSON.stringify({ segments: [{ section: "context", source: "screen", text: "Your chart shows a breakout." }] });
    const a = parseAnalysis(reply, { candles: cs, intervalMs: MIN, feedUsable: true, screenshotAttached: false });
    expect(a.segments[0]).toMatchObject({ source: "interpretation", downgraded: true });
    const b = parseAnalysis(reply, { candles: cs, intervalMs: MIN, feedUsable: true, screenshotAttached: true });
    expect(b.segments[0].source).toBe("screen");
    const noShot = buildAnalysisPrompt({
      ...base,
      hasScreenshot: false,
      feed: { usable: false, statusText: "off", match: { state: "unverified", reason: "" }, pressure: null, vap: [] },
    });
    expect(noShot).toContain('NO screenshot this time — do not use "screen"');
  });

  it("keeps feed source when the feed is usable", () => {
    const reply = JSON.stringify({ segments: [{ section: "observations", source: "feed", text: "Buys 70%." }] });
    expect(parseAnalysis(reply, { candles: cs, intervalMs: MIN, feedUsable: true }).segments[0].source).toBe("feed");
  });

  it("falls back to sentence segments for unstructured replies", () => {
    const a = parseAnalysis("Price is ranging. Watch the highs. **Careful** near resistance!", { candles: cs, intervalMs: MIN, feedUsable: true });
    expect(a.fallback).toBe(true);
    expect(a.segments.length).toBeGreaterThan(0);
    expect(a.segments.every((s) => s.source === "interpretation")).toBe(true);
  });

  it("snaps times and rejects off-chart times", () => {
    const ctx = { candles: cs, intervalMs: MIN, feedUsable: true };
    expect(snapTime(cs[4].time + 59_000, ctx)).toBe(cs[4].time);
    expect(snapTime(0, ctx)).toBeNull();
  });
});

describe("evidence + replay", () => {
  const cs = candles(5);
  const tape = new TradeTape();
  tape.addMany([
    t(1, cs[1].time + 1000, cs[1].low + 1, 1, "buy"),
    t(2, cs[1].time + 2000, cs[1].low + 2, 2, "sell"),
    t(3, cs[2].time + 1000, cs[2].low + 1, 4, "buy"),
  ]);
  const ctx = { tape, candles: cs, intervalMs: MIN, feedUsable: true, feedSince: cs[1].time };

  it("collects the trades inside a highlighted candle with aggressor totals", () => {
    const e = collectEvidence({ kind: "candle", time: cs[1].time }, ctx);
    expect(e.trades.map((x) => x.id)).toEqual(["1", "2"]);
    expect(e.buyVolume).toBe(1);
    expect(e.sellVolume).toBe(2);
    expect(e.byPrice.length).toBeGreaterThan(0);
  });

  it("explains missing evidence (no feed, before feed start)", () => {
    expect(collectEvidence({ kind: "candle", time: cs[1].time }, { ...ctx, feedUsable: false }).note).toMatch(/came from your screen and the chart/);
    expect(collectEvidence({ kind: "candle", time: cs[0].time }, ctx).note).toMatch(/before ADA Trader started watching trades/);
  });

  it("replays a sequence with running totals and compressed gaps", () => {
    const trades = tape.all();
    expect(replayFrame(trades, 0).index).toBe(0);
    const end = replayFrame(trades, 10_000, 4, 2000);
    expect(end.done).toBe(true);
    expect(end.buy).toBe(5);
    expect(end.sell).toBe(2);
    expect(replayFrame([], 0).done).toBe(true);
  });
});

describe("speech sync", () => {
  it("fires each segment's start before speaking it, in order, and can cancel", async () => {
    const segs: Segment[] = ["a b c", "d e", "f"].map((text, i) => ({ id: String(i), text, source: "screen", section: "context" }));
    const events: string[] = [];
    const h = speakSegments(segs, {
      speaker: async (text) => {
        events.push(`speak:${text}`);
      },
      onSegmentStart: (s) => events.push(`start:${s.id}`),
    });
    await h.done;
    expect(events).toEqual(["start:0", "speak:a b c", "start:1", "speak:d e", "start:2", "speak:f"]);

    const started: string[] = [];
    const h2 = speakSegments(segs, {
      speaker: (_text, signal) => new Promise((_r, rej) => signal.addEventListener("abort", () => rej(new Error("x")))),
      onSegmentStart: (s) => started.push(s.id),
    });
    h2.cancel();
    await h2.done;
    expect(started).toEqual(["0"]);
    expect(estimateSpeechMs("one two three four five six seven eight nine ten")).toBeGreaterThan(3000);
  });
});

describe("screen tracker", () => {
  it("tracks the user's app only while ADA Trader is not focused, and falls back to screens", async () => {
    let focused = false;
    let now = 0;
    let calls = 0;
    const tr = new ScreenTracker(
      {
        captureFocusedWindow: async () => {
          calls++;
          return { data: "AAA", width: 10, height: 10 };
        },
        captureScreens: async () => [{ data: "SCR", width: 1, height: 1 }],
        selfFocused: () => focused,
        now: () => now,
      },
      2000,
    );
    focused = true;
    await tr.poke();
    expect(calls).toBe(0);
    expect((await tr.imagesForQuestion()).source).toBe("screens");
    focused = false;
    await tr.poke();
    expect(tr.latest()?.dataUrl).toBe("data:image/png;base64,AAA");
    await tr.poke(); // throttled
    expect(calls).toBe(1);
    expect((await tr.imagesForQuestion()).source).toBe("tracked");
    now = 200_000;
    expect((await tr.imagesForQuestion(90_000)).images[0]).toBe("data:image/png;base64,SCR");
  });
});

describe("settings", () => {
  it("defaults to OFF and sanitizes stored values", () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadTrader88Settings(s)).toEqual(DEFAULT_TRADER88_SETTINGS);
    expect(DEFAULT_TRADER88_SETTINGS.enabled).toBe(false);
    saveTrader88Settings({ ...DEFAULT_TRADER88_SETTINGS, enabled: true, productId: "eth-usd", granularity: 7 }, s);
    const back = loadTrader88Settings(s);
    expect(back.enabled).toBe(true);
    expect(back.productId).toBe("ETH-USD");
    expect(back.granularity).toBe(60);
    store.set(TRADER88_STORAGE_KEY, "{broken");
    expect(loadTrader88Settings(s).enabled).toBe(false);
  });
});

describe("local pressure explanation", () => {
  it("separates feed measurement from interpretation and highlights the window", () => {
    const cs = candles(5);
    const now = cs[4].time + 30_000;
    const trades: Trade[] = Array.from({ length: 20 }, (_, i) => t(i, now - 29_000 + i * 1000, 97000, 1, i < 17 ? "buy" : "sell"));
    const r = computePressure({ trades, now, feedStatus: "live", lastMessageAt: now, match: { state: "matched", reason: "" } });
    const segs = explainPressure(r, "BTC-USD", cs, MIN, true);
    expect(segs.map((s) => s.source)).toEqual(["feed", "feed", "interpretation"]);
    expect(segs[1].highlight?.kind).toBe("zone");
    expect(segs[2].text).toMatch(/One possible reason/);
    expect(segs[0].text).toBe("Buyers have taken over the last 30 seconds.");
  });
});
