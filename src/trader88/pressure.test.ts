import { describe, it, expect } from "vitest";
import { parseCoinbaseMessage } from "./coinbase";
import { TradeTape } from "./tape";
import { computePressure, detectShift, describePressure } from "./pressure";
import type { MatchResult } from "./types";
import buyerHeavy from "./__fixtures__/buyer_heavy.json";
import sellerHeavy from "./__fixtures__/seller_heavy.json";
import balanced from "./__fixtures__/balanced.json";
import buyingIntoStall from "./__fixtures__/buying_into_stall.json";
import lowActivity from "./__fixtures__/low_activity.json";
import stale from "./__fixtures__/stale.json";

interface Recording {
  name: string;
  now: number;
  messages: { at: number; raw: string }[];
  expect: { status: string; bias: string | null; interpretation: string | null };
}

const matched: MatchResult = { state: "matched", reason: "test" };

/** Replays a recording through the real Coinbase parser into a tape. */
function replay(rec: Recording, match: MatchResult = matched) {
  const tape = new TradeTape();
  let lastMessageAt: number | null = null;
  for (const m of rec.messages) {
    if (m.at > rec.now) break;
    const parsed = parseCoinbaseMessage(m.raw);
    if (parsed.kind === "trade") tape.add(parsed.trade);
    if (parsed.kind === "trade" || parsed.kind === "heartbeat") lastMessageAt = m.at;
  }
  return computePressure({ trades: tape.all(), now: rec.now, feedStatus: "live", lastMessageAt, match });
}

const recordings = [buyerHeavy, sellerHeavy, balanced, buyingIntoStall, lowActivity, stale] as Recording[];

describe("pressure meter — recorded cases", () => {
  for (const rec of recordings) {
    it(`${rec.name}: status ${rec.expect.status}, bias ${rec.expect.bias}`, () => {
      const r = replay(rec);
      expect(r.status).toBe(rec.expect.status);
      expect(r.bias).toBe(rec.expect.bias);
      expect(r.interpretation?.kind ?? null).toBe(rec.expect.interpretation);
    });
  }

  it("buyer-heavy: buys dominate and price rose over the same window", () => {
    const r = replay(buyerHeavy as Recording);
    expect(r.buyShare!).toBeGreaterThan(0.65);
    expect(r.priceChange!).toBeGreaterThan(0);
    expect(r.windowEnd - r.windowStart).toBe(30_000);
    expect(r.trades.length).toBe(r.tradeCount);
  });

  it("seller-heavy: sells dominate and price fell", () => {
    const r = replay(sellerHeavy as Recording);
    expect(r.buyShare!).toBeLessThan(0.35);
    expect(r.priceChange!).toBeLessThan(0);
  });

  it("buying into a stall reports both measurements and absorption as one possible interpretation", () => {
    const r = replay(buyingIntoStall as Recording);
    const d = describePressure(r, "BTC-USD");
    // Both measurements, in plain words…
    expect(d.measurement).toMatch(/buyers pushed [\d.]+ BTC and sellers pushed [\d.]+ BTC/);
    expect(d.measurement).toMatch(/The price (did not change|went (up|down) \$[\d.,]+) in that time\./);
    // …and absorption offered only as one possible reason.
    expect(d.interpretation).toMatch(/One possible reason: sellers were quietly selling/);
    expect(d.interpretation).toMatch(/absorption/);
  });

  it("low activity explains why it can't tell who is in control", () => {
    const r = replay(lowActivity as Recording);
    expect(r.statusDetail).toMatch(/too few to tell who is in control/);
    expect(r.interpretation).toBeNull();
  });

  it("stale feed reports how long it has been silent", () => {
    const r = replay(stale as Recording);
    expect(r.statusDetail).toMatch(/No new trades or updates for \d+ seconds/);
  });

  it("mismatched chart/feed never reports a bias", () => {
    const r = replay(buyerHeavy as Recording, { state: "mismatch", reason: "Your chart shows ETH-USD" });
    expect(r.status).toBe("mismatch");
    expect(r.bias).toBeNull();
  });

  it("feed off or unsupported ⇒ unavailable", () => {
    const off = computePressure({ trades: [], now: 0, feedStatus: "off", lastMessageAt: null, match: matched });
    expect(off.status).toBe("unavailable");
    const uns = computePressure({ trades: [], now: 0, feedStatus: "unsupported", lastMessageAt: null, match: matched });
    expect(uns.status).toBe("unavailable");
    expect(uns.statusDetail).toMatch(/Live trades aren't available/);
  });

  it("detects a bias shift between ok readings only", () => {
    const a = replay(balanced as Recording);
    const b = replay(buyerHeavy as Recording);
    const low = replay(lowActivity as Recording);
    expect(detectShift(a, b)).toBe(true);
    expect(detectShift(a, a)).toBe(false);
    expect(detectShift(low, b)).toBe(false);
    expect(detectShift(null, b)).toBe(false);
  });
});

describe("plain language (6th–8th grade)", () => {
  const JARGON = /\b(initiated|aggressor|aggressive|bps|basis points?|invalidat\w*|interpretation|instrument|stale|liquidity|vwap|order flow|venue)\b/i;
  const texts = recordings.flatMap((rec) => {
    const r = replay(rec);
    const d = describePressure(r, "BTC-USD");
    return [r.statusDetail, d.measurement, d.interpretation ?? ""].filter(Boolean);
  });

  it("meter messages avoid trading jargon", () => {
    for (const t of texts) expect(JARGON.test(t)).toBe(false);
  });

  it("meter messages use short sentences (25 words or fewer)", () => {
    for (const t of texts) {
      for (const sentence of t.split(/(?<=[.!?])\s+/)) {
        expect(sentence.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(25);
      }
    }
  });
});
