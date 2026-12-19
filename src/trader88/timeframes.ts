import { candlesUrl, parseCoinbaseCandles } from "./coinbase";
import { demoCandles } from "./demoFeed";
import type { Candle } from "./types";

export const frames = [
  [60, "1m"], [180, "3m"], [300, "5m"], [600, "10m"], [900, "15m"],
  [1800, "30m"], [3600, "1h"], [14400, "4h"], [21600, "6h"], [86400, "1D"],
] as const;

export const defaultFrames = [60, 300, 600, 900, 3600, 14400, 86400];

export function groupCandles(bars: readonly Candle[], seconds: number, anchor = 0): Candle[] {
  const width = seconds * 1000;
  const result: Candle[] = [];
  for (const bar of bars) {
    const time = anchor + Math.floor((bar.time - anchor) / width) * width;
    const last = result.at(-1);
    if (!last || last.time !== time) {
      result.push({ ...bar, time });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    last.volume += bar.volume;
    last.buyVolume += bar.buyVolume;
    last.sellVolume += bar.sellVolume;
  }
  return result;
}

export function baseInterval(seconds: number) {
  const sources: Record<number, number> = { 180: 60, 600: 300, 1800: 900, 14400: 3600 };
  return sources[seconds] ?? seconds;
}

export function candleQuery(symbol: string, seconds: number, demo: boolean) {
  return {
    queryKey: ["trader88-candles", symbol, seconds, demo],
    queryFn: async () => {
      if (demo) return demoCandles(seconds);
      const response = await fetch(candlesUrl(symbol, seconds));
      if (!response.ok) throw new Error("Coinbase candles HTTP " + response.status + " for " + symbol);
      return parseCoinbaseCandles(await response.json());
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  };
}
