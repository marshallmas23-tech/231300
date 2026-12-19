/**
 * Keeps the most recent screenshot of the user's OWN trading app.
 *
 * Reuses ClickyX's automatic screen tracking: when the auto-capture engine
 * reports a changed frame (`auto-capture-frame`) — or on a slow fallback
 * interval — and the ADA Trader window is NOT focused, the focused window is
 * captured. Asking a question therefore uses the chart the user was just
 * looking at, not ADA Trader's own window.
 */
export interface Frame {
  dataUrl: string;
  width: number;
  height: number;
  at: number;
}

export interface TrackerDeps {
  captureFocusedWindow(): Promise<{ data: string; width: number; height: number } | null>;
  captureScreens(): Promise<{ data: string; width: number; height: number }[]>;
  /** True while the ADA Trader window has focus (frames then would show itself). */
  selfFocused(): boolean;
  now?(): number;
}

export function toDataUrl(data: string): string {
  if (data.startsWith("data:")) return data;
  const mime = data.startsWith("/9j/") ? "image/jpeg" : "image/png";
  return `data:${mime};base64,${data}`;
}

export class ScreenTracker {
  private frame: Frame | null = null;
  private inflight = false;
  private lastAttempt = -Infinity;
  constructor(
    private readonly deps: TrackerDeps,
    private readonly minIntervalMs = 2000,
  ) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  latest(): Frame | null {
    return this.frame;
  }

  /** Called on auto-capture-frame events and on the fallback interval. */
  async poke(): Promise<void> {
    const now = this.now();
    if (this.inflight || now - this.lastAttempt < this.minIntervalMs || this.deps.selfFocused()) return;
    this.inflight = true;
    this.lastAttempt = now;
    try {
      const img = await this.deps.captureFocusedWindow();
      if (img?.data) this.frame = { dataUrl: toDataUrl(img.data), width: img.width, height: img.height, at: this.now() };
    } catch {
      /* capture permission missing etc. — keep the previous frame */
    } finally {
      this.inflight = false;
    }
  }

  /**
   * Images to attach to a question: the tracked frame if fresh, otherwise a
   * capture of all screens (up to 2) as a fallback.
   */
  async imagesForQuestion(maxAgeMs = 90_000): Promise<{ images: string[]; source: "tracked" | "screens" | "none" }> {
    if (this.frame && this.now() - this.frame.at <= maxAgeMs) {
      return { images: [this.frame.dataUrl], source: "tracked" };
    }
    try {
      const screens = await this.deps.captureScreens();
      const imgs = screens.filter((s) => s.data).slice(0, 2).map((s) => toDataUrl(s.data));
      return imgs.length ? { images: imgs, source: "screens" } : { images: [], source: "none" };
    } catch {
      return { images: [], source: "none" };
    }
  }
}
