/**
 * ADA Trader window. Your live chart stays in your own trading app; this
 * window shows a synchronized, interactive chart of the same instrument that
 * the assistant highlights while it explains — plus clickable evidence and the
 * pressure meter. Analysis only: no order entry exists anywhere in this UI.
 */
import { useMemo, useState } from "react";
import { Chart, hlKey } from "./components/Chart";
import { EvidenceDrawer, Explanation, PressureMeter } from "./components/Panels";
import { DEMO_MODE, useTrader88, type AskState } from "./useTrader88";
import type { Highlight } from "./types";

const PRODUCTS = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "LTC-USD", "AVAX-USD", "LINK-USD"];
const GRANULARITIES: [number, string][] = [
  [60, "1-minute candles"],
  [300, "5-minute candles"],
  [900, "15-minute candles"],
  [3600, "1-hour candles"],
];

const ASK_LABEL: Record<AskState, string> = {
  idle: "Hold to ask a question",
  listening: "Listening… let go when you're done",
  capturing: "Looking at your screen…",
  thinking: "Thinking…",
  speaking: "Talking — click to stop",
  error: "Hold to ask a question",
};

export default function TraderApp() {
  const e = useTrader88();
  const [text, setText] = useState("");
  const [replay, setReplay] = useState<{ time: number; price: number | null } | null>(null);

  const current = e.turns[0];
  const highlights = useMemo(
    () => (current?.segments.map((s) => s.highlight).filter(Boolean) as Highlight[]) ?? [],
    [current],
  );
  const feedLabel: Record<string, string> = {
    live: "On",
    stale: "Delayed",
    connecting: "Connecting…",
    off: "Off",
    unsupported: "Not available",
    error: "Problem — retrying",
  };
  const trackedAgo = e.trackedAt ? Math.round((e.now - e.trackedAt) / 1000) : null;
  const busy = e.askState === "capturing" || e.askState === "thinking";

  return (
    <div className="t88-app">
      <header className="t88-top">
        <div className="t88-brand">
          <span className="t88-logo">ADA</span> Trader
          <span className="t88-analysis" title="ADA Trader only explains what's happening. It can't buy, sell, or touch your account.">
            Explains only · never buys or sells
          </span>
          {DEMO_MODE && <span className="t88-demo">Practice mode — fake data</span>}
        </div>
        <div className="t88-controls">
          <label>
            Market (Coinbase)
            <select
              value={e.settings.productId}
              onChange={(ev) => e.updateSettings({ productId: ev.target.value })}
              aria-label="Market"
            >
              {[...new Set([e.settings.productId, ...PRODUCTS])].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <select
            value={e.settings.granularity}
            onChange={(ev) => e.updateSettings({ granularity: Number(ev.target.value) })}
            aria-label="Candle size"
          >
            {GRANULARITIES.map(([g, l]) => (
              <option key={g} value={g}>
                {l}
              </option>
            ))}
          </select>
          <span
            className={`t88-pill t88-pill-${e.feedStatus}`}
            title={e.feedDetail || "Live trades from Coinbase"}
            data-testid="t88-feed-status"
          >
            Live trades: {feedLabel[e.feedStatus] ?? e.feedStatus}
          </span>
          <span className={`t88-pill t88-match-${e.match.state}`} title={e.match.reason} data-testid="t88-match">
            {e.match.state === "matched"
              ? "✓ Matches your chart"
              : e.match.state === "mismatch"
                ? "✗ Doesn't match your chart"
                : "? Not sure it matches your chart"}
          </span>
          {!DEMO_MODE && (
            <span className="t88-pill" title="ADA Trader looks at your trading app when you ask a question">
              {trackedAgo == null ? "Hasn't seen your screen yet" : `Saw your screen ${trackedAgo} seconds ago`}
            </span>
          )}
        </div>
      </header>

      {e.match.state === "mismatch" && (
        <div className="t88-banner" data-testid="t88-mismatch">
          {e.match.reason} So I'll leave trade numbers out of my answers. I can still explain what's on your screen.
          {suggestProduct(e.screenInstrument?.symbol) && suggestProduct(e.screenInstrument?.symbol) !== e.settings.productId && (
            <button onClick={() => e.updateSettings({ productId: suggestProduct(e.screenInstrument?.symbol)! })}>
              Switch ADA Trader to {suggestProduct(e.screenInstrument?.symbol)}
            </button>
          )}
        </div>
      )}

      <main className="t88-main">
        <section className="t88-chart-col">
          {e.candlesError ? (
            <div className="t88-error">Sorry, the chart didn't load. Check your internet connection. ({e.candlesError})</div>
          ) : e.candlesLoading ? (
            <div className="t88-empty">Loading the chart…</div>
          ) : (
            <Chart
              candles={e.candles}
              intervalMs={e.intervalMs}
              levels={e.levels}
              vap={e.vap}
              highlights={highlights}
              active={e.activeHighlight}
              replay={replay}
              onHighlightClick={(h) => e.inspect(h)}
            />
          )}
          <div className="t88-chart-foot">
            Drag to move · scroll to zoom · double-click to reset · click a candle or yellow box to see its trades · bars on
            the right: <span className="t88-buy">green = buyers pushed</span>, <span className="t88-sell">red = sellers pushed</span>
            {e.feedSince && ` (since ${new Date(e.feedSince).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})`}
          </div>
          {e.evidence && (
            <EvidenceDrawer evidence={e.evidence} onClose={() => { e.closeEvidence(); setReplay(null); }} onReplayFrame={setReplay} />
          )}
        </section>

        <aside className="t88-side">
          <PressureMeter
            reading={e.pressure}
            symbol={e.instrument.symbol}
            onInspect={e.explainMeter}
            shiftRecent={e.lastShiftAt != null && e.now - e.lastShiftAt < 15_000}
          />

          <div className="t88-ask">
            <button
              className={`t88-mic t88-mic-${e.askState}`}
              data-testid="t88-mic"
              disabled={busy}
              onPointerDown={() => {
                if (e.askState === "speaking") e.stopSpeaking();
                else if (!busy) void e.startListening();
              }}
              onPointerUp={() => {
                if (e.askState === "listening") void e.stopListening();
              }}
            >
              <span aria-hidden>●</span> {ASK_LABEL[e.askState]}
            </button>
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                void e.ask(text);
                setText("");
              }}
            >
              <input
                value={text}
                onChange={(ev) => setText(ev.target.value)}
                placeholder="Or type a question, like: What's going on right now?"
                aria-label="Ask ADA Trader"
                data-testid="t88-input"
              />
            </form>
            <div className="t88-toggles">
              <label>
                <input type="checkbox" checked={e.settings.answerVoice} onChange={(ev) => e.updateSettings({ answerVoice: ev.target.checked })} />
                Answer when I talk to ClickyX
              </label>
              <label>
                <input type="checkbox" checked={e.settings.desktopCaptions} onChange={(ev) => e.updateSettings({ desktopCaptions: ev.target.checked })} />
                Show words on my screen
              </label>
              <label>
                <input type="checkbox" checked={e.settings.announceShifts} onChange={(ev) => e.updateSettings({ announceShifts: ev.target.checked })} />
                Tell me when buyers or sellers take over
              </label>
              <label>
                <input type="checkbox" checked={e.settings.feedEnabled} onChange={(ev) => e.updateSettings({ feedEnabled: ev.target.checked })} />
                Use live trades
              </label>
            </div>
          </div>

          <Explanation
            turns={e.turns}
            activeSegmentId={e.activeSegmentId}
            onSegmentClick={(s) => {
              if (s.highlight) e.inspect(s.highlight);
            }}
            onReplay={e.replaySegments}
          />
        </aside>
      </main>
      <span hidden data-testid="t88-active-highlight">{hlKey(e.activeHighlight)}</span>
    </div>
  );
}

/** Map a symbol read off the user's screen to a Coinbase product id, if plausible. */
function suggestProduct(sym: string | null | undefined): string | null {
  if (!sym) return null;
  const m = sym.toUpperCase().replace(/^.*:/, "").replace(/XBT/, "BTC").match(/^([A-Z0-9]{2,10})[-/]?(USDT|USDC|USD)$/);
  return m ? `${m[1]}-USD` : null;
}
