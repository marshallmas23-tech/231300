import { frames } from "./timeframes";
/**
 * ADA Trader mode settings — local-first (localStorage), shared between the
 * main ClickyX window and the ADA Trader window via the `storage` event.
 *
 * Default: mode OFF. With the mode off nothing in ClickyX changes.
 */
export interface Trader88Settings {
  enabled: boolean;
  /** Coinbase product id, e.g. "BTC-USD". */
  productId: string;
  /** Candle size in seconds (Coinbase granularity). */
  granularity: number;
  /** Answer always-on / push-to-talk voice questions while the window is open. */
  answerVoice: boolean;
  /** Speak a short note when the pressure bias shifts. */
  announceShifts: boolean;
  /** Mirror spoken explanations as a caption on the desktop overlay. */
  desktopCaptions: boolean;
  /** Connect the live trade feed (Milestone 2/3). */
  feedEnabled: boolean;
}

export const TRADER88_STORAGE_KEY = "clickyx.trader88.v1";

export const DEFAULT_TRADER88_SETTINGS: Trader88Settings = {
  enabled: false,
  productId: "BTC-USD",
  granularity: 60,
  answerVoice: true,
  announceShifts: false,
  desktopCaptions: true,
  feedEnabled: true,
};

export function loadTrader88Settings(storage: Pick<Storage, "getItem"> | null = safeStorage()): Trader88Settings {
  try {
    const raw = storage?.getItem(TRADER88_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TRADER88_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Trader88Settings>;
    return sanitize({ ...DEFAULT_TRADER88_SETTINGS, ...parsed });
  } catch {
    return { ...DEFAULT_TRADER88_SETTINGS };
  }
}

export function saveTrader88Settings(
  s: Trader88Settings,
  storage: Pick<Storage, "setItem"> | null = safeStorage(),
): Trader88Settings {
  const clean = sanitize(s);
  try {
    storage?.setItem(TRADER88_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* storage unavailable — keep in memory */
  }
  return clean;
}

function sanitize(s: Trader88Settings): Trader88Settings {
  const product = String(s.productId || "").trim().toUpperCase();
  return {
    enabled: s.enabled === true,
    productId: /^[A-Z0-9]{2,10}-[A-Z0-9]{2,6}$/.test(product) ? product : DEFAULT_TRADER88_SETTINGS.productId,
    granularity: frames.some(([seconds]) => seconds === Number(s.granularity)) ? Number(s.granularity) : 60,
    answerVoice: s.answerVoice !== false,
    announceShifts: s.announceShifts === true,
    desktopCaptions: s.desktopCaptions !== false,
    feedEnabled: s.feedEnabled !== false,
  };
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
