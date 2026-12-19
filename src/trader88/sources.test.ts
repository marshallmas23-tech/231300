import { describe, expect, it } from "vitest";
import { adaNote, compareChart, describeChart, parseTimeframe, planSources, tickerOf, SCREEN_VIEW_MAX_AGE_MS } from "./sources";

const NOW = 1_800_000_000_000;
const ada = { exchange: "coinbase", symbol: "BTC-USD", intervalSec: 60, price: 97_250 };
const aaplScreen = { exchange: "IBKR", symbol: "AAPL", intervalSec: 300, price: 190.12, at: NOW };
const btcScreen = { exchange: "Coinbase", symbol: "COINBASE:BTCUSD", intervalSec: 60, price: 97_260, at: NOW };

describe("timeframes and tickers", () => {
  it("reads the candle sizes trading apps show", () => {
    expect(parseTimeframe("1m")).toBe(60);
    expect(parseTimeframe("5")).toBe(300); // TradingView: bare number = minutes
    expect(parseTimeframe("15 min")).toBe(900);
    expect(parseTimeframe("1H")).toBe(3_600);
    expect(parseTimeframe("4 hours")).toBe(14_400);
    expect(parseTimeframe("D")).toBe(86_400);
    expect(parseTimeframe("1D")).toBe(86_400);
    expect(parseTimeframe("Daily")).toBe(86_400);
    expect(parseTimeframe("m5")).toBe(300);
    expect(parseTimeframe("")).toBeNull();
    expect(parseTimeframe("soon")).toBeNull();
  });

  it("normalises stock and crypto symbols", () => {
    expect(tickerOf("NASDAQ:AAPL")).toBe("AAPL");
    expect(tickerOf("aapl")).toBe("AAPL");
    expect(tickerOf("COINBASE:BTCUSD")).toBe("BTC-USD");
    expect(tickerOf("BTC/USD")).toBe("BTC-USD");
    expect(tickerOf("")).toBeNull();
  });
});

describe("compareChart", () => {
  it("AAPL 5-minute on IBKR is never matched to Bitcoin 1-minute on Coinbase", () => {
    const c = compareChart(aaplScreen, ada, "ada", NOW);
    expect(c.state).toBe("mismatch");
    expect(c.problems).toEqual(expect.arrayContaining(["market", "exchange", "timeframe"]));
  });

  it("flags the same market on a different candle size", () => {
    const c = compareChart({ ...btcScreen, intervalSec: 300 }, ada, "ada", NOW);
    expect(c).toMatchObject({ state: "mismatch", problems: ["timeframe"] });
  });

  it("flags a price that is clearly different data", () => {
    const c = compareChart({ ...btcScreen, price: 90_000 }, ada, "ada", NOW);
    expect(c).toMatchObject({ state: "mismatch", problems: ["price"] });
  });

  it("matches only when market, exchange, candle size and price all agree", () => {
    expect(compareChart(btcScreen, ada, "ada", NOW).state).toBe("matched");
  });

  it("can't confirm when something on the screen is unreadable, or the reading is old", () => {
    expect(compareChart({ ...btcScreen, intervalSec: null }, ada, "ada", NOW)).toMatchObject({ state: "unverified", missing: ["timeframe"] });
    expect(compareChart({ ...btcScreen, price: null }, ada, "ada", NOW)).toMatchObject({ state: "unverified", missing: ["price"] });
    expect(compareChart(null, ada, "ada", NOW)).toMatchObject({ state: "unverified", missing: ["screen"] });
    expect(compareChart({ ...btcScreen, at: NOW - SCREEN_VIEW_MAX_AGE_MS - 1 }, ada, "ada", NOW).state).toBe("unverified");
  });

  it("accepts broker one-minute data for any candle size of the same stock", () => {
    const broker = { exchange: "ibkr", symbol: "AAPL", intervalSec: 60, price: 190.1 };
    expect(compareChart(aaplScreen, broker, "broker", NOW).state).toBe("matched");
    expect(compareChart({ ...aaplScreen, symbol: "MSFT" }, broker, "broker", NOW).state).toBe("mismatch");
  });
});

describe("planSources: broker → screen → ADA chart", () => {
  const broker = { exchange: "ibkr", symbol: "AAPL", intervalSec: 60, price: 190.1 };

  it("uses the broker first when it matches the screen", () => {
    const p = planSources({ screen: aaplScreen, ada, broker, screenshot: true, now: NOW });
    expect(p).toMatchObject({ primary: "broker", useBroker: true, useAda: false, note: null });
  });

  it("falls back to the screen and warns when ADA's chart doesn't match", () => {
    const p = planSources({ screen: aaplScreen, ada, broker: null, screenshot: true, now: NOW });
    expect(p).toMatchObject({ primary: "screen", useBroker: false, useAda: false });
    expect(p.note).toContain("AAPL, 5-minute candles");
    expect(p.note).toContain("BTC-USD, 1-minute candles, from Coinbase");
    expect(p.note).toContain("won't use ADA's chart");
    expect(p.note).toContain("what I can see on your screen");
  });

  it("uses ADA's chart only when it is verified", () => {
    expect(planSources({ screen: btcScreen, ada, broker: null, screenshot: false, now: NOW })).toMatchObject({ primary: "ada", useAda: true, note: null });
    const blind = planSources({ screen: null, ada, broker: null, screenshot: false, now: NOW });
    expect(blind.primary).toBe("none");
    expect(blind.note).toMatch(/can't see your screen/);
  });

  it("says when the broker is on a different stock", () => {
    const p = planSources({ screen: aaplScreen, ada, broker: { ...broker, symbol: "TSLA" }, screenshot: true, now: NOW });
    expect(p.useBroker).toBe(false);
    expect(p.note).toMatch(/^Your broker data is for TSLA/);
  });

  it("explains in plain words", () => {
    expect(describeChart({ symbol: "NASDAQ:AAPL", intervalSec: 300, exchange: "ibkr" })).toBe("AAPL, 5-minute candles, from IBKR");
    expect(adaNote(btcScreen, ada, compareChart(btcScreen, ada, "ada", NOW))).toBeNull();
    for (const s of [aaplScreen, null]) {
      const note = adaNote(s, ada, compareChart(s, ada, "ada", NOW))!;
      expect(note.split(/[.!?]/).every((sentence) => sentence.trim().split(/\s+/).length <= 25)).toBe(true);
    }
  });
});
