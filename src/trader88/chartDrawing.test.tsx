import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { commands } from "../bindings";
import { DEMO_MODE, useTrader88 } from "./useTrader88";
import TraderApp from "./TraderApp";

it("stops a delayed microphone startup when the user has already released the button", async () => {
  const client = new QueryClient();
  let finish!: () => void;
  const start = vi.spyOn(commands, "startRecording").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const stop = vi.spyOn(commands, "stopRecording").mockRejectedValue(new Error("transcriber unavailable"));
  const ui = render(<QueryClientProvider client={client}><TraderApp /></QueryClientProvider>);
  try {
    const button = ui.getByTestId("t88-mic");
    button.setPointerCapture = vi.fn();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, isPrimary: true });
    expect(start).toHaveBeenCalledTimes(1);
    fireEvent.lostPointerCapture(button, { pointerId: 1 });
    await act(async () => finish());
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(ui.getByText(/Voice transcription failed:.*transcriber unavailable/)).toBeTruthy();
  } finally {
    ui.unmount();
    start.mockRestore();
    stop.mockRestore();
    client.clear();
  }
});

it("draws candle-derived range levels when the configured model has no API key", async () => {
  const client = new QueryClient();
  const time = Date.now();
  client.setQueryData(["trader88-candles", "BTC-USD", 60, DEMO_MODE], [
    { time, open: 100, close: 102, high: 105, low: 98, volume: 4, buyVolume: 0, sellVolume: 0 },
  ]);
  const model = vi.spyOn(commands, "trader88Analyze").mockRejectedValue(new Error("Anthropic API key not configured"));
  const hook = renderHook(useTrader88, { wrapper: ({ children }: PropsWithChildren) =>
    <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  try {
    await act(async () => { await hook.result.current.ask("Draw chart levels"); });
    const turn = hook.result.current.turns[0];
    expect(turn).toMatchObject({ local: true, drawingChart: "BTC-USD:60000" });
    expect(turn.segments.map(s => s.highlight).filter(Boolean)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "level", price: 98 }),
      expect.objectContaining({ kind: "level", price: 105 }),
    ]));
  } finally {
    hook.unmount();
    model.mockRestore();
    client.clear();
  }
});

it("answers the selected historical candle instead of the newest one without a provider or screenshot", async () => {
  const client = new QueryClient();
  const time = Math.floor(Date.now()/60000)*60000-3600000;
  const bar = {time,open:100,close:102,high:105,low:98,volume:4,buyVolume:0,sellVolume:0};
  client.setQueryData(["trader88-candles","BTC-USD",60,DEMO_MODE],[bar,{...bar,time:time+60000,close:99}]);
  const model = vi.spyOn(commands,"trader88Analyze").mockRejectedValue(new Error("Anthropic API key not configured"));
  const hook=renderHook(useTrader88,{wrapper:({children}:PropsWithChildren)=>
    <QueryClientProvider client={client}>{children}</QueryClientProvider>});
  try {
    const question="what happened at the highlighted candle";
    await act(async()=>hook.result.current.ask(question));
    expect(hook.result.current.turns[0].segments[0].text).toContain("Click a candle");
    act(()=>hook.result.current.inspect({kind:"candle",time}));
    await act(async()=>hook.result.current.ask(question));
    const answer=hook.result.current.turns[0];
    expect(answer).toMatchObject({local:true,screenSource:"none",candleAnswer:true});
    expect(answer.segments[0].text).toContain("rose 2.00%");
    expect(answer.segments[0].highlight).toEqual({kind:"candle",time});
    expect(model).not.toHaveBeenCalled();
  } finally {
    hook.unmount();
    model.mockRestore();
    client.clear();
  }
});
