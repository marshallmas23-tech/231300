import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { baseInterval, candleQuery, defaultFrames, frames, groupCandles } from "./timeframes";
import { momentumRibbon } from "./levels";
import { mergeTradesIntoCandles } from "./tape";
import type { Candle, Trade } from "./types";

type Props = {
  symbol: string;
  demo: boolean;
  selected: number;
  onSelect(seconds: number): void;
  candles: readonly Candle[];
  trade?: Trade;
  stock?: boolean;
  unavailable?: boolean;
  /** Shown when this symbol/timeframe isn't confirmed to be the user's chart. */
  warning?: string;
};

function readFrames(key: string) {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(stored)) {
      const valid = frames.map(([n]) => n).filter(n => stored.includes(n));
      if (valid.length > 0 && valid.length <= 7) return valid;
    }
  } catch { /* Use defaults when storage is unavailable. */ }
  return defaultFrames;
}

export function TimeframeDashboard({ symbol, demo, selected, onSelect, candles, stock, trade, unavailable, warning }: Props) {
  const key = "ada.timeframes." + (stock ? "stocks" : "crypto");
  const [visible, setVisible] = useState<number[]>(() => readFrames(key));
  const [editing, setEditing] = useState(false);
  const bases = stock ? [] : [...new Set(visible.map(baseInterval))];
  const histories = useQueries({ queries: bases.map(n => candleQuery(symbol, n, demo)) });
  const latest = candles.at(-1);

  function save(next: number[]) {
    setVisible(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session only */ }
  }

  function signal(seconds: number) {
    if (unavailable) return "Offline";
    let bars = candles;
    if (stock) {
      if (!latest) return "Waiting";
      bars = groupCandles(candles, seconds, candles[0].time);
    } else if (selected !== seconds) {
      const source = baseInterval(seconds);
      const query = histories[bases.indexOf(source)];
      if (query.isError) return "Offline";
      if (!query.data) return "Loading";
      bars = groupCandles(query.data, seconds);
      if (trade && bars.length) bars = mergeTradesIntoCandles(bars, [trade], seconds * 1000);
    }
    if (bars.length < 21) return "Need history";
    const direction = momentumRibbon(bars).at(-1)!.direction;
    return direction > 0 ? "Bullish" : direction < 0 ? "Bearish" : "Flat";
  }

  return (
    <section className="t88-frames" aria-label="Multi-timeframe momentum">
      <div className="t88-frame-head">
        <strong>Momentum</strong>
        <span>9 / 21 EMA · {symbol}</span>
        {warning && <span className="t88-frame-warning" data-testid="t88-frames-warning" title="These signals are for ADA's chart. Check the market and candle size on your screen.">⚠ {warning}</span>}
        <button onClick={() => setEditing(!editing)} aria-expanded={editing}>{editing ? "Done" : "Customize"}</button>
      </div>
      <div className="t88-frame-list">
        {frames.filter(([n]) => visible.includes(n)).map(([seconds, label]) => {
          const state = signal(seconds);
          const limited = state === "Need history";
          return (
            <button key={seconds} aria-pressed={selected === seconds}
              title={limited ? "At least 21 candles are needed for this timeframe" : "View " + label + " candles"}
              onClick={() => onSelect(seconds)}>
              <strong>{label}</strong>
              <span data-signal={state}>{state === "Bullish" ? "↗ " : state === "Bearish" ? "↘ " : ""}{state}</span>
            </button>
          );
        })}
      </div>
      {editing && <div className="t88-frame-edit">
        <span>Choose up to 7 · {visible.length}/7</span>
        {frames.map(([n, label]) => {
          const checked = visible.includes(n);
          return <label key={n}>
            <input type="checkbox" checked={checked} disabled={checked ? visible.length === 1 : visible.length >= 7}
              onChange={() => save(checked ? visible.filter(x => x !== n) : [...visible, n])} />{label}
          </label>;
        })}
        <button onClick={() => save(defaultFrames)}>Reset</button>
      </div>}
    </section>
  );
}
