/**
 * ADA Trader window. Your live chart stays in your own trading app; this
 * window shows a synchronized, interactive chart of the same instrument that
 * the assistant highlights while it explains — plus clickable evidence and the
 * pressure meter. Analysis only: no order entry exists anywhere in this UI.
 */
import { useOrbStatus } from "./AdaOrb";
import { Workspace } from "./Workspace";
import { useMemo, useRef, useState } from "react";
import { Chart, hlKey, IndicatorLegend } from "./components/Chart";
import { EvidenceDrawer, Explanation, PressureMeter } from "./components/Panels";
import { DEMO_MODE, useTrader88, type AskState } from "./useTrader88";
import type { Highlight } from "./types";
import { frames } from "./timeframes";
import { TimeframeDashboard } from "./TimeframeDashboard";
import { IbkrChart } from "./IbkrChart";

const PRODUCTS = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "LTC-USD", "AVAX-USD", "LINK-USD"];
const GRANULARITIES = frames.map(([seconds, label]) => {
  const unit = seconds >= 86400 ? "day" : seconds >= 3600 ? "hour" : "minute";
  return [seconds, label.slice(0, -1) + "-" + unit + " candles"] as const;
});

const ASK_LABEL: Record<AskState, string> = {
  idle: "Hold to ask a question",
  listening: "Listening… let go when you're done",
  transcribing: "Transcribing…",
  capturing: "Looking at your screen…",
  thinking: "Thinking…",
  speaking: "Talking — click to stop",
  error: "Hold to ask a question",
};

export default function TraderApp() {
  const [stockMode, setStockMode] = useState(false);
  return <Workspace>{stockMode
    ? <IbkrChart onBack={() => setStockMode(false)} />
    : <CoinbaseChart onOpenStocks={() => setStockMode(true)} />}</Workspace>;
}

function CoinbaseChart({ onOpenStocks }: { onOpenStocks(): void }) {
  const e = useTrader88();
  useOrbStatus(e.askState);
  const pendingRecording = useRef<Promise<boolean> | null>(null);
  function releaseMicrophone() {
    const started = pendingRecording.current;
    pendingRecording.current = null;
    void started?.then(ok => { if (ok) void e.stopListening(); });
  }
  const [text, setText] = useState("");
  const [drawingClearedAt, setDrawingClearedAt] = useState<Record<string, number>>({});
  const [replay, setReplay] = useState<{ time: number; price: number | null } | null>(null);

  const current = e.turns[0];
  const drawing = e.turns.find((turn) => turn.drawingChart === e.chartKey);
  const visibleDrawing = drawing && drawing.id > (drawingClearedAt[e.chartKey] ?? 0) ? drawing : undefined;
  const explanationTurns = useMemo(() => e.turns.map((turn) =>
    turn.drawingChart && turn !== visibleDrawing
      ? { ...turn, segments: turn.segments.map((segment) => ({ ...segment, highlight: undefined })) }
      : turn
  ), [e.turns, visibleDrawing]);
  const highlights = useMemo(() => {
    const marks = new Map<string, Highlight>();
    for (const segment of visibleDrawing?.segments ?? []) {
      const mark = segment.highlight;
      if (mark && mark.kind !== "candle") marks.set(hlKey(mark), mark);
    }
    if (!current?.drawingChart || current === visibleDrawing) {
      for (const segment of current?.segments ?? []) {
        if (segment.highlight) marks.set(hlKey(segment.highlight), segment.highlight);
      }
    }
    return [...marks.values()];
  }, [current, visibleDrawing]);
  const hasDrawings = visibleDrawing?.segments.some(({ highlight }) => highlight && highlight.kind !== "candle");
  const active = current?.drawingChart && current !== visibleDrawing ? null : e.activeHighlight;
  const feedLabel: Record<string, string> = {
    live: "On",
    stale: "Delayed",
    connecting: "Connecting…",
    off: "Off",
    unsupported: "Not available",
    error: "Problem — retrying",
  };
  const trackedAgo = e.trackedAt ? Math.round((e.now - e.trackedAt) / 1000) : null;
  const busy = e.askState === "transcribing" || e.askState === "capturing" || e.askState === "thinking";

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
          <button className="t88-source-button" onClick={onOpenStocks}>IBKR stocks</button>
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
            title={DEMO_MODE ? "Simulated practice trades" : e.feedDetail || "Live trades from Coinbase"}
            data-testid="t88-feed-status"
          >
            {DEMO_MODE ? "Simulated trades" : "Live trades"}: {feedLabel[e.feedStatus] ?? e.feedStatus}
          </span>
          <span className={`t88-pill t88-match-${e.adaCheck.state}`} title={e.adaNote ?? "ADA's chart matches the chart on your screen."} data-testid="t88-match">
            {e.adaCheck.state === "matched"
              ? "✓ Matches your chart"
              : e.adaCheck.state === "mismatch"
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
      <TimeframeDashboard symbol={e.settings.productId} demo={DEMO_MODE} selected={e.settings.granularity}
        onSelect={granularity => e.updateSettings({ granularity })} candles={e.candles}
        trade={e.feedStatus === "live" ? e.latestTrade : undefined} unavailable={!!e.candlesError}
        warning={e.adaCheck.state === "mismatch" ? "Not the chart on your screen" : e.adaCheck.state === "unverified" ? "Not checked against your screen" : undefined} />

      {e.adaCheck.state === "mismatch" && e.match.state !== "mismatch" && (
        <div className="t88-banner" data-testid="t88-source-warning">
          {e.adaNote} I'll answer from your screen instead.
          {e.screenView?.intervalSec && e.screenView.intervalSec !== e.intervalMs / 1000 &&
            GRANULARITIES.some(([sec]) => sec === e.screenView!.intervalSec) && (
            <button onClick={() => e.updateSettings({ granularity: e.screenView!.intervalSec! })}>
              Switch ADA to {GRANULARITIES.find(([sec]) => sec === e.screenView!.intervalSec)![1]}
            </button>
          )}
        </div>
      )}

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
              key={e.chartKey}
              candles={e.candles}
              intervalMs={e.intervalMs}
              levels={e.levels}
              highlights={highlights}
              active={active}
              replay={replay}
              onHighlightClick={(h) => e.inspect(h)}
            />
          )}
          <div className="t88-chart-foot">
            <IndicatorLegend />
            Drag to move · scroll to zoom · double-click to reset · click a candle or yellow box to see its trades
            {e.feedSince && ` (since ${new Date(e.feedSince).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})`}
          </div>
          <div className="t88-drawing-tools">
            <button
              disabled={busy || e.askState === "listening" || !!e.candlesError || e.candles.length === 0}
              onClick={() => void e.ask("Explain the trend and draw the key support and resistance levels on this chart.", true)}
            >
              Analyze chart &amp; draw levels
            </button>
            {visibleDrawing && hasDrawings && (
              <button onClick={() => setDrawingClearedAt((cleared) => ({ ...cleared, [e.chartKey]: visibleDrawing.id }))}>
                Clear AI drawings
              </button>
            )}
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
              onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                if (e.askState === "speaking") e.stopSpeaking();
                else if (!busy && !pendingRecording.current) {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  pendingRecording.current = e.startListening();
                }
              }}
              onPointerUp={releaseMicrophone}
              onPointerCancel={releaseMicrophone}
              onLostPointerCapture={releaseMicrophone}
            >
              <span aria-hidden>●</span> {ASK_LABEL[e.askState]}
            </button>
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!text.trim() || busy) return;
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
              <button className="t88-source-button" type="submit" disabled={busy || !text.trim()}>Send</button>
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
                {DEMO_MODE ? "Use simulated trades" : "Use live trades"}
              </label>
            </div>
          </div>

          <Explanation
            turns={explanationTurns}
            activeSegmentId={e.activeSegmentId}
            onSegmentClick={(s) => {
              if (s.highlight) e.inspect(s.highlight);
            }}
            onReplay={e.replaySegments}
          />
        </aside>
      </main>
      <span hidden data-testid="t88-active-highlight">{hlKey(active)}</span>
    </div>
  );
}

/** Map a symbol read off the user's screen to a Coinbase product id, if plausible. */
function suggestProduct(sym: string | null | undefined): string | null {
  if (!sym) return null;
  const m = sym.toUpperCase().replace(/^.*:/, "").replace(/XBT/, "BTC").match(/^([A-Z0-9]{2,10})[-/]?(USDT|USDC|USD)$/);
  return m ? `${m[1]}-USD` : null;
}
