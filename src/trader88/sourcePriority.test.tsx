import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { commands } from "../bindings";
import { DEMO_MODE, useTrader88 } from "./useTrader88";

const MIN = 60_000;
const start = Math.floor(Date.now() / MIN) * MIN - 40 * MIN;
const bars = Array.from({ length: 40 }, (_, i) => ({
  time: start + i * MIN, open: 97_200 + i, close: 97_201 + i, high: 97_205 + i, low: 97_195 + i, volume: 1, buyVolume: 0, sellVolume: 0,
}));
const lastClose = bars[bars.length - 1].close;

function reply(screen: Record<string, unknown>) {
  return JSON.stringify({
    screen_instrument: screen,
    segments: [
      { section: "context", source: "screen", text: "The chart is climbing.", highlight: { kind: "candle", time: bars[39].time, label: "Now" } },
      { section: "observations", source: "feed", text: "Buyers made 60% of trades.", highlight: { kind: "level", price: bars[30].high, label: "Floor" } },
    ],
  });
}

function setup(screen: Record<string, unknown>) {
  const client = new QueryClient();
  client.setQueryData(["trader88-candles", "BTC-USD", 60, DEMO_MODE], bars);
  vi.spyOn(commands, "captureFocusedWindow").mockResolvedValue(null);
  vi.spyOn(commands, "captureScreens").mockResolvedValue([{ id: 1, width: 2, height: 2, data: "iVBORw0K" }] as never);
  const model = vi.spyOn(commands, "trader88Analyze").mockResolvedValue(reply(screen));
  const hook = renderHook(useTrader88, { wrapper: ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  return { hook, model, client };
}

afterEach(() => vi.restoreAllMocks());

it("never answers an AAPL 5-minute screen with ADA's Bitcoin 1-minute chart", async () => {
  const { hook, model, client } = setup({ exchange: "IBKR", symbol: "AAPL", timeframe: "5m", price: 190.12 });
  try {
    // A typed or spoken question: the screen is read first.
    await act(async () => { await hook.result.current.ask("What's happening on this chart?"); });
    expect(model.mock.calls[0][0]).toContain("DATA PRIORITY");
    expect(model.mock.calls[0][1]).toHaveLength(1); // the screenshot was sent
    const turn = hook.result.current.turns[0];
    expect(turn.segments[0].text).toContain("Your screen shows AAPL, 5-minute candles");
    expect(turn.segments[0].text).toContain("won't use ADA's chart");
    expect(turn.segments.every((s) => !s.highlight)).toBe(true); // nothing drawn on the wrong chart
    expect(turn.segments.some((s) => s.source === "feed")).toBe(false); // no Coinbase trade numbers
    expect(hook.result.current.adaCheck.state).toBe("mismatch");

    // Local candle answers from ADA's chart are refused, with an explanation.
    await act(async () => { await hook.result.current.ask("What did the latest candle do?"); });
    const candle = hook.result.current.turns[0];
    expect(candle.segments).toHaveLength(1);
    expect(candle.segments[0].text).toContain("Ask about your screen instead");
    expect(candle.segments[0].text).not.toContain("Open $");

    // Drawing levels on ADA's chart is refused too.
    await act(async () => { await hook.result.current.ask("Explain the trend and draw the key levels.", true); });
    expect(hook.result.current.turns[0].segments[0].text).toContain("Switch ADA's chart to match your screen");
    expect(model).toHaveBeenCalledTimes(1);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it("uses ADA's chart and its highlights when the screen shows the same chart", async () => {
  const { hook, client } = setup({ exchange: "Coinbase", symbol: "BTCUSD", timeframe: "1m", price: lastClose });
  try {
    await act(async () => { await hook.result.current.ask("What's happening on this chart?"); });
    const turn = hook.result.current.turns[0];
    expect(turn.segments[0].id).not.toBe("source-note");
    expect(turn.segments.filter((s) => s.highlight)).toHaveLength(2);
    expect(hook.result.current.adaCheck.state).toBe("matched");

    await act(async () => { await hook.result.current.ask("What did the latest candle do?"); });
    expect(hook.result.current.turns[0].segments[0].text).toContain("1-minute candle for BTC-USD");
  } finally {
    hook.unmount();
    client.clear();
  }
});

it("warns, and says what it can see, when it can't confirm the screen", async () => {
  const { hook, client } = setup({ symbol: "BTCUSD" }); // no exchange, candle size or price readable
  try {
    await act(async () => { await hook.result.current.ask("What's happening?"); });
    const note = hook.result.current.turns[0].segments[0];
    expect(note.id).toBe("source-note");
    expect(note.text).toMatch(/couldn't read the exchange, candle size and price on your screen/);
    expect(note.text).toContain("BTC-USD, 1-minute candles, from Coinbase");
    expect(hook.result.current.adaCheck.state).toBe("unverified");
  } finally {
    hook.unmount();
    client.clear();
  }
});
