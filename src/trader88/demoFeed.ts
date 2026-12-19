/**
 * Browser-preview market data (NOT used inside the Tauri app).
 *
 * Emits messages in Coinbase's real wire format through a fake socket so the
 * production parser/feed path is exercised. Regimes cycle (or can be forced
 * for tests via `window.dispatchEvent(new CustomEvent("t88-demo", { detail: { regime } }))`):
 * buyers, sellers, balanced, absorption, quiet (low activity), stale (silent).
 */
import type { SocketLike } from "./coinbase";
import type { Candle } from "./types";

export type DemoRegime = "buyers" | "sellers" | "balanced" | "absorption" | "quiet" | "stale";

let regime: DemoRegime = "balanced";
let forced = false;
let price = 97_250;
let tradeId = 1;

if (typeof window !== "undefined") {
  window.addEventListener("t88-demo", (e) => {
    const r = (e as CustomEvent<{ regime?: DemoRegime | "auto" }>).detail?.regime;
    if (r === "auto") forced = false;
    else if (r) {
      regime = r;
      forced = true;
    }
  });
}

export function demoRegime(): DemoRegime {
  return regime;
}

export function demoCandles(intervalSec: number, count = 180, now = Date.now()): Candle[] {
  const step = intervalSec * 1000;
  const end = Math.floor(now / step) * step;
  let p = 96_800;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Candle[] = [];
  for (let i = count - 1; i >= 1; i--) {
    const open = p;
    const drift = Math.sin((count - i) / 17) * 6 + (rnd() - 0.48) * 22;
    const close = open + drift;
    const high = Math.max(open, close) + rnd() * 12;
    const low = Math.min(open, close) - rnd() * 12;
    out.push({ time: end - i * step, open, high, low, close, volume: 2 + rnd() * 6, buyVolume: 0, sellVolume: 0 });
    p = close;
  }
  price = p;
  return out;
}

export class DemoSocket implements SocketLike {
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onerror: SocketLike["onerror"] = null;
  onclose: SocketLike["onclose"] = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private product = "BTC-USD";
  private ticks = 0;
  private closed = false;

  constructor() {
    setTimeout(() => {
      if (!this.closed) this.onopen?.({});
    }, 30);
  }

  send(data: string): void {
    if (this.closed) return;
    try {
      const m = JSON.parse(data) as { product_ids?: string[] };
      this.product = m.product_ids?.[0] ?? this.product;
    } catch {
      /* ignore */
    }
    this.emit({ type: "subscriptions", channels: [{ name: "matches", product_ids: [this.product] }] });
    this.timers.push(setInterval(() => this.tick(), 250));
    this.timers.push(
      setInterval(() => {
        if (regime !== "stale") this.emit({ type: "heartbeat", product_id: this.product, time: new Date().toISOString() });
      }, 1000),
    );
  }

  close(): void {
    this.closed = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private tick(): void {
    this.ticks++;
    if (!forced && this.ticks % 100 === 0) {
      const cycle: DemoRegime[] = ["balanced", "buyers", "absorption", "sellers", "balanced", "quiet"];
      regime = cycle[(this.ticks / 100) % cycle.length];
    }
    if (regime === "stale") return;
    const n = regime === "quiet" ? (Math.random() < 0.02 ? 1 : 0) : 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const buyP =
        regime === "buyers" ? 0.8 : regime === "sellers" ? 0.2 : regime === "absorption" ? 0.85 : 0.5;
      const aggressor = Math.random() < buyP ? "buy" : "sell";
      const drift =
        regime === "buyers" ? 0.9 : regime === "sellers" ? -0.9 : regime === "absorption" ? 0 : 0;
      const noise = regime === "absorption" ? (Math.random() - 0.5) * 0.6 : (Math.random() - 0.5) * 3;
      price = Math.max(1, price + drift + noise);
      this.emit({
        type: "match",
        trade_id: tradeId++,
        side: aggressor === "buy" ? "sell" : "buy",
        size: (0.002 + Math.random() * 0.08).toFixed(8),
        price: price.toFixed(2),
        product_id: this.product,
        time: new Date().toISOString(),
      });
    }
  }

  private emit(obj: unknown): void {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
}
