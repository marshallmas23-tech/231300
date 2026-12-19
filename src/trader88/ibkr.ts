import type { Candle } from "./types";

interface Snapshot {
  symbol: string;
  status: string;
  updatedAt: number | null;
  extendedHours: boolean;
  candles: Candle[];
}

export function parseIbkrSnapshot(raw: string): Snapshot {
  const data: Partial<Snapshot> | null = JSON.parse(raw);
  if (!data || typeof data.symbol !== "string" || typeof data.status !== "string" ||
      (data.updatedAt !== null && !Number.isFinite(data.updatedAt)) ||
      typeof data.extendedHours !== "boolean" || !Array.isArray(data.candles) ||
      data.candles.length > 390) {
    throw new Error("The IBKR connector returned an invalid candle response.");
  }
  let previous = 0;
  for (const candle of data.candles) {
    if (!candle || ![candle.time, candle.open, candle.high, candle.low, candle.close, candle.volume,
      candle.buyVolume, candle.sellVolume].every(Number.isFinite) || candle.time <= previous ||
      candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close)) {
      throw new Error("The IBKR connector returned an invalid candle.");
    }
    previous = candle.time;
  }
  return data as Snapshot;
}
