/**
 * Coinbase Exchange public market data adapter (spot only).
 *
 * - Live trades: WebSocket `matches` channel (public, no API key).
 *   Coinbase's `side` field is the MAKER side, so the aggressor is the
 *   opposite: side "sell" ⇒ a buyer lifted the offer ⇒ buyer-initiated.
 * - Candles: public REST `/products/{id}/candles`.
 *
 * Analysis-only: this adapter only reads public market data.
 */
import type { Candle, Side, Trade } from "./types";

export const COINBASE_WS_URL = "wss://ws-feed.exchange.coinbase.com";
export const COINBASE_REST_URL = "https://api.exchange.coinbase.com";
export const COINBASE_EXCHANGE_ID = "coinbase";

/** Granularities Coinbase's candles endpoint accepts (seconds). */
export const COINBASE_GRANULARITIES = [60, 300, 900, 3600, 21600, 86400] as const;

export type CoinbaseMessage =
  | { kind: "trade"; productId: string; trade: Trade }
  | { kind: "heartbeat"; productId: string; time: number }
  | { kind: "subscribed"; productIds: string[] }
  | { kind: "error"; message: string }
  | { kind: "ignored" };

export function aggressorFromMakerSide(makerSide: string): Side | null {
  if (makerSide === "sell") return "buy";
  if (makerSide === "buy") return "sell";
  return null;
}

export function parseCoinbaseMessage(raw: unknown): CoinbaseMessage {
  let msg: Record<string, unknown>;
  try {
    msg = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
  } catch {
    return { kind: "error", message: "Unparseable feed message" };
  }
  if (!msg || typeof msg !== "object") return { kind: "ignored" };
  const type = msg.type;
  if (type === "match" || type === "last_match") {
    const side = aggressorFromMakerSide(String(msg.side));
    const price = Number(msg.price);
    const size = Number(msg.size);
    const time = Date.parse(String(msg.time));
    if (!side || !Number.isFinite(price) || !Number.isFinite(size) || !Number.isFinite(time)) {
      return { kind: "ignored" };
    }
    return {
      kind: "trade",
      productId: String(msg.product_id),
      trade: { id: String(msg.trade_id), price, size, time, side },
    };
  }
  if (type === "heartbeat") {
    return { kind: "heartbeat", productId: String(msg.product_id), time: Date.parse(String(msg.time)) };
  }
  if (type === "subscriptions") {
    const channels = (msg.channels as { product_ids?: string[] }[] | undefined) ?? [];
    const ids = new Set<string>();
    for (const c of channels) for (const p of c.product_ids ?? []) ids.add(p);
    return { kind: "subscribed", productIds: [...ids] };
  }
  if (type === "error") {
    return { kind: "error", message: String(msg.reason ?? msg.message ?? "Feed error") };
  }
  return { kind: "ignored" };
}

export function subscribeMessage(productId: string): string {
  return JSON.stringify({
    type: "subscribe",
    product_ids: [productId],
    channels: ["matches", "heartbeat"],
  });
}

export function candlesUrl(productId: string, granularitySec: number): string {
  return `${COINBASE_REST_URL}/products/${encodeURIComponent(productId)}/candles?granularity=${granularitySec}`;
}

/** Coinbase returns [time(s), low, high, open, close, volume], newest first. */
export function parseCoinbaseCandles(rows: unknown): Candle[] {
  if (!Array.isArray(rows)) return [];
  const out: Candle[] = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 6) continue;
    const [t, low, high, open, close, volume] = r.map(Number);
    if (![t, low, high, open, close, volume].every(Number.isFinite)) continue;
    out.push({ time: t * 1000, open, high, low, close, volume, buyVolume: 0, sellVolume: 0 });
  }
  return out.sort((a, b) => a.time - b.time);
}

// ── Live connection ────────────────────────────────────────────────────────

export interface SocketLike {
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export interface FeedCallbacks {
  onTrade(trade: Trade): void;
  /** Any message (trade or heartbeat) — used for staleness. */
  onActivity(at: number): void;
  onState(state: "connecting" | "live" | "error" | "off", detail?: string): void;
}

export interface FeedOptions {
  productId: string;
  socketFactory?: (url: string) => SocketLike;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
}

/** Reconnecting Coinbase matches subscriber. */
export class CoinbaseTradeFeed {
  private socket: SocketLike | null = null;
  private stopped = true;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  readonly productId: string;
  private readonly factory: (url: string) => SocketLike;
  private readonly baseMs: number;
  private readonly maxMs: number;

  constructor(opts: FeedOptions, private readonly cb: FeedCallbacks) {
    this.productId = opts.productId;
    this.factory =
      opts.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
    this.baseMs = opts.reconnectBaseMs ?? 1000;
    this.maxMs = opts.reconnectMaxMs ?? 15000;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const s = this.socket;
    this.socket = null;
    if (s) {
      // Detach every handler so a socket that is still opening (or has
      // messages in flight) can't push trades into the next feed's tape.
      s.onopen = null;
      s.onmessage = null;
      s.onerror = null;
      s.onclose = null;
      try {
        s.close();
      } catch {
        /* already closed */
      }
    }
    this.cb.onState("off");
  }

  private connect(): void {
    this.cb.onState("connecting");
    let s: SocketLike;
    try {
      s = this.factory(COINBASE_WS_URL);
    } catch (e) {
      this.cb.onState("error", String(e));
      this.scheduleReconnect();
      return;
    }
    this.socket = s;
    s.onopen = () => {
      if (this.stopped || this.socket !== s) return;
      s.send(subscribeMessage(this.productId));
    };
    s.onmessage = (ev) => {
      if (this.stopped || this.socket !== s) return;
      const m = parseCoinbaseMessage(ev.data);
      if (m.kind === "trade") {
        if (m.productId !== this.productId) return;
        this.attempts = 0;
        this.cb.onActivity(Date.now());
        this.cb.onTrade(m.trade);
      } else if (m.kind === "heartbeat") {
        this.cb.onActivity(Date.now());
      } else if (m.kind === "subscribed") {
        if (m.productIds.includes(this.productId)) this.cb.onState("live");
        else this.cb.onState("error", `Coinbase didn't send trades for ${this.productId}. Check the market name.`);
      } else if (m.kind === "error") {
        this.cb.onState("error", m.message);
      }
    };
    s.onerror = () => {
      this.cb.onState("error", "Couldn't connect to live trades. Trying again…");
    };
    s.onclose = () => {
      if (this.socket === s) this.socket = null;
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = Math.min(this.maxMs, this.baseMs * 2 ** this.attempts);
    this.attempts += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.stopped) this.connect();
    }, delay);
  }
}
