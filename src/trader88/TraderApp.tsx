/**
 * 88 Trader window. Your live chart stays in your own trading app; this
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
  [60, "1m"],
  [300, "5m"],
  [900, "15m"],
  [3600, "1h"],
];

const ASK_LABEL: Record<AskState, string> = {
  idle: "Hold to ask",
  listening: "Listening… release to send",
  capturing: "Reading your screen…",
  thinking: "Analyzing…",
  speaking: "Speaking — click to stop",
  error: "Hold to ask",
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
    live: "Live",
    stale: "Stale",
    connecting: "Connecting",
    off: "Off",
    unsupported: "Unsupported",
    error: "Error",
  };
  const trackedAgo = e.trackedAt ? Math.round((e.now - e.trackedAt) / 1000) : null;
  const busy = e.askState === "capturing" || e.askState === "thinking";

  return (
    <div className="t88-app">
      <header className="t88-top">
        <div className="t88-brand">
          <span className="t88-logo">88</span> Trader
          <span className="t88-analysis" title="88 Trader explains markets. It cannot place, change or cancel orders.">
            Analysis only · no orders
          </span>
          {DEMO_MODE && <span className="t88-demo">Browser preview — simulated data</span>}
        </div>
        <div className="t88-controls">
          <label>
            Coinbase
            <select
              value={e.settings.productId}
              onChange={(ev) => e.updateSettings({ productId: ev.target.value })}
              aria-label="Instrument"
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
            title={e.feedDetail || `Coinbase trade feed: ${e.feedStatus}`}
            data-testid="t88-feed-status"
          >
            Feed: {feedLabel[e.feedStatus] ?? e.feedStatus}
          </span>
          <span className={`t88-pill t88-match-${e.match.state}`} title={e.match.reason} data-testid="t88-match">
            Chart match: {e.match.state}
          </span>
          {!DEMO_MODE && (
            <span className="t88-pill" title="Screenshot of your trading app used when you ask">
              Screen: {trackedAgo == null ? "waiting" : `tracked ${trackedAgo}s ago`}
            </span>
          )}
        </div>
      </header>

      {e.match.state === "mismatch" && (
        <div className="t88-banner" data-testid="t88-mismatch">
          {e.match.reason} Feed measurements are hidden from explanations; screen-based explanations still work.
          {suggestProduct(e.screenInstrument?.symbol) && suggestProduct(e.screenInstrument?.symbol) !== e.settings.productId && (
            <button onClick={() => e.updateSettings({ productId: suggestProduct(e.screenInstrument?.symbol)! })}>
              Switch 88 Trader to {suggestProduct(e.screenInstrument?.symbol)}
            </button>
          )}
        </div>
      )}

      <main className="t88-main">
        <section className="t88-chart-col">
          {e.candlesError ? (
            <div className="t88-error">Couldn't load candles: {e.candlesError}</div>
          ) : e.candlesLoading ? (
            <div className="t88-empty">Loading chart…</div>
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
            Drag to pan · wheel to zoom · double-click to reset · click any highlight or candle to inspect its trades ·
            right-hand bars = <span className="t88-buy">buyer</span>/<span className="t88-sell">seller</span>-initiated volume
            {e.feedSince && ` since ${new Date(e.feedSince).toLocaleTimeString()}`}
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
                placeholder="…or type: What's happening? Where are the levels?"
                aria-label="Ask 88 Trader"
                data-testid="t88-input"
              />
            </form>
            <div className="t88-toggles">
              <label>
                <input type="checkbox" checked={e.settings.answerVoice} onChange={(ev) => e.updateSettings({ answerVoice: ev.target.checked })} />
                Answer ClickyX voice
              </label>
              <label>
                <input type="checkbox" checked={e.settings.desktopCaptions} onChange={(ev) => e.updateSettings({ desktopCaptions: ev.target.checked })} />
                Desktop captions
              </label>
              <label>
                <input type="checkbox" checked={e.settings.announceShifts} onChange={(ev) => e.updateSettings({ announceShifts: ev.target.checked })} />
                Announce pressure shifts
              </label>
              <label>
                <input type="checkbox" checked={e.settings.feedEnabled} onChange={(ev) => e.updateSettings({ feedEnabled: ev.target.checked })} />
                Live trade feed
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
