/**
 * 88 Trader side panels: pressure meter, explanation (labelled segments),
 * evidence drawer with trade list + replay.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { PressureReading } from "../pressure";
import { fmtPrice, formatSize } from "../pressure";
import type { Evidence } from "../evidence";
import { replayFrame } from "../evidence";
import type { Highlight, Segment, SegmentSection, SegmentSource, Trade } from "../types";
import type { Turn } from "../useTrader88";

export const SOURCE_LABEL: Record<SegmentSource, string> = {
  screen: "Screen",
  feed: "Feed",
  interpretation: "Interpretation",
};
export const SOURCE_HINT: Record<SegmentSource, string> = {
  screen: "Observed on your trading app's screen",
  feed: "Measured from the live trade feed",
  interpretation: "The assistant's reading — one possibility, not a fact",
};
const SECTION_LABEL: Record<SegmentSection, string> = {
  context: "What's happening",
  levels: "Levels to watch",
  entries: "Potential entry scenarios",
  invalidation: "What would invalidate them",
  observations: "Practical observations",
};

export function SourceBadge({ source }: { source: SegmentSource }) {
  return (
    <span className={`t88-badge t88-badge-${source}`} title={SOURCE_HINT[source]}>
      {SOURCE_LABEL[source]}
    </span>
  );
}

// ── Pressure meter ──────────────────────────────────────────────────────────

const STATUS_LABEL: Record<PressureReading["status"], string> = {
  ok: "Live",
  unavailable: "Unavailable",
  mismatch: "Feed doesn't match chart",
  stale: "Stale",
  low_activity: "Low activity",
};

export function PressureMeter({
  reading,
  symbol,
  onInspect,
  shiftRecent,
}: {
  reading: PressureReading;
  symbol: string;
  onInspect(): void;
  shiftRecent: boolean;
}) {
  const ok = reading.status === "ok";
  const share = reading.buyShare;
  const pct = share == null ? 50 : Math.round(share * 100);
  const secs = Math.round((reading.windowEnd - reading.windowStart) / 1000);
  const chg = reading.priceChange;
  return (
    <button
      className={`t88-meter t88-meter-${reading.status}`}
      onClick={onInspect}
      data-testid="t88-meter"
      data-status={reading.status}
      data-bias={reading.bias ?? ""}
      title="Click to inspect the volume breakdown and replay the price response"
    >
      <div className="t88-meter-head">
        <span className="t88-meter-title">Recent trade activity · last {secs}s</span>
        <span className={`t88-chip t88-chip-${reading.status}`}>{STATUS_LABEL[reading.status]}</span>
        {shiftRecent && ok && <span className="t88-chip t88-chip-shift">Shift</span>}
      </div>
      <div className={`t88-meter-bar ${ok ? "" : "t88-meter-bar-off"}`} aria-label={`Buyer-initiated ${pct}%`}>
        <div className="t88-meter-buy" style={{ width: `${ok ? pct : 50}%` }} />
        <div className="t88-meter-sell" style={{ width: `${ok ? 100 - pct : 50}%` }} />
      </div>
      {reading.status === "ok" || reading.status === "low_activity" ? (
        <div className="t88-meter-nums">
          <span className="t88-buy">Buy-initiated {formatSize(reading.buyVolume)}</span>
          <span className="t88-sell">Sell-initiated {formatSize(reading.sellVolume)}</span>
          <span className={chg == null ? "" : chg > 0 ? "t88-buy" : chg < 0 ? "t88-sell" : ""}>
            Price {chg == null ? "—" : `${chg >= 0 ? "+" : "−"}${fmtPrice(Math.abs(chg))}`}
            {reading.priceChangeBps != null && ` (${reading.priceChangeBps >= 0 ? "+" : ""}${reading.priceChangeBps.toFixed(1)} bps)`}
          </span>
          <span className="t88-dim">{reading.tradeCount} trades</span>
        </div>
      ) : null}
      {!ok && <div className="t88-meter-detail">{reading.statusDetail}</div>}
      {ok && reading.interpretation && (
        <div className="t88-meter-interp">
          <SourceBadge source="interpretation" /> {reading.interpretation.text}
        </div>
      )}
      <div className="t88-meter-foot">
        <SourceBadge source="feed" /> Coinbase {symbol} trades · measured, not predicted
      </div>
    </button>
  );
}

// ── Explanation ─────────────────────────────────────────────────────────────

export function Explanation({
  turns,
  activeSegmentId,
  onSegmentClick,
  onReplay,
}: {
  turns: Turn[];
  activeSegmentId: string | null;
  onSegmentClick(seg: Segment): void;
  onReplay(segments: Segment[]): void;
}) {
  if (turns.length === 0) {
    return (
      <div className="t88-empty">
        <p>
          Ask by voice — <em>"What's happening on this chart?"</em> — or type a question. 88 Trader reads your trading app's
          screen, explains the market out loud, and highlights each candle, level or zone on this chart as it talks.
        </p>
        <Legend />
      </div>
    );
  }
  const [current, ...older] = turns;
  return (
    <div className="t88-explain" data-testid="t88-explanation">
      <TurnView turn={current} activeSegmentId={activeSegmentId} onSegmentClick={onSegmentClick} onReplay={onReplay} />
      {older.length > 0 && (
        <details className="t88-older">
          <summary>Earlier answers ({older.length})</summary>
          {older.map((t) => (
            <TurnView key={t.id} turn={t} activeSegmentId={null} onSegmentClick={onSegmentClick} onReplay={onReplay} />
          ))}
        </details>
      )}
      <Legend />
    </div>
  );
}

function TurnView({
  turn,
  activeSegmentId,
  onSegmentClick,
  onReplay,
}: {
  turn: Turn;
  activeSegmentId: string | null;
  onSegmentClick(seg: Segment): void;
  onReplay(segments: Segment[]): void;
}) {
  const groups = useMemo(() => {
    const g: { section: SegmentSection; segs: Segment[] }[] = [];
    for (const s of turn.segments) {
      const last = g[g.length - 1];
      if (last && last.section === s.section) last.segs.push(s);
      else g.push({ section: s.section, segs: [s] });
    }
    return g;
  }, [turn.segments]);
  return (
    <div className="t88-turn">
      <div className="t88-q">
        <span>“{turn.question}”</span>
        {turn.segments.length > 0 && (
          <button className="t88-link" onClick={() => onReplay(turn.segments)} title="Speak this answer again">
            ↻ Replay explanation
          </button>
        )}
      </div>
      <div className="t88-turn-meta">
        {turn.screenSource === "tracked"
          ? "Read from your trading app (tracked screen)"
          : turn.screenSource === "screens"
            ? "Read from a full-screen capture"
            : "No screenshot — chart data only"}
        {turn.fallback && turn.segments.length > 0 && " · unstructured reply, shown as interpretation"}
      </div>
      {turn.error && <div className="t88-error">Couldn't get an explanation: {turn.error}</div>}
      {groups.map((g, gi) => (
        <div key={gi} className="t88-section">
          <h4>{SECTION_LABEL[g.section]}</h4>
          {g.segs.map((s) => (
            <div
              key={s.id}
              role="button"
              tabIndex={0}
              className={`t88-seg ${s.id === activeSegmentId ? "t88-seg-active" : ""} ${s.highlight ? "t88-seg-hl" : ""}`}
              data-testid="t88-segment"
              data-source={s.source}
              onClick={() => onSegmentClick(s)}
              onKeyDown={(e) => e.key === "Enter" && onSegmentClick(s)}
            >
              <SourceBadge source={s.source} />
              <span className="t88-seg-text">{s.text}</span>
              {s.downgraded && (
                <span className="t88-dim" title="The model cited the feed, but no matched live feed backed it">
                  {" "}
                  (not feed-verified)
                </span>
              )}
              {s.highlight && <span className="t88-seg-pin">{hlLabel(s.highlight)} ▸</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function hlLabel(h: Highlight): string {
  if (h.kind === "candle") return "candle";
  if (h.kind === "level") return fmtPrice(h.price);
  return "zone";
}

export function Legend() {
  return (
    <div className="t88-legend">
      {(Object.keys(SOURCE_LABEL) as SegmentSource[]).map((s) => (
        <span key={s}>
          <SourceBadge source={s} /> {SOURCE_HINT[s]}
        </span>
      ))}
    </div>
  );
}

// ── Evidence drawer ─────────────────────────────────────────────────────────

export function EvidenceDrawer({
  evidence,
  onClose,
  onReplayFrame,
}: {
  evidence: Evidence;
  onClose(): void;
  onReplayFrame(f: { time: number; price: number | null } | null): void;
}) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [frame, setFrame] = useState<ReturnType<typeof replayFrame> | null>(null);
  const startRef = useRef(0);
  const raf = useRef<number | null>(null);
  const trades = evidence.trades;

  useEffect(() => {
    setPlaying(false);
    setFrame(null);
    onReplayFrame(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evidence]);

  useEffect(() => {
    if (!playing) return;
    startRef.current = performance.now();
    const loop = () => {
      const f = replayFrame(trades, performance.now() - startRef.current, speed);
      setFrame(f);
      onReplayFrame({ time: f.time, price: f.price });
      if (f.done) {
        setPlaying(false);
        return;
      }
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, trades]);

  const total = evidence.buyVolume + evidence.sellVolume;
  const buyPct = total ? Math.round((evidence.buyVolume / total) * 100) : 0;
  const shown = frame ? trades.slice(0, frame.index + 1) : trades;
  const rows = shown.slice(-150).reverse();
  const maxRow = Math.max(...evidence.byPrice.map((r) => r.buy + r.sell), 1e-12);

  return (
    <div className="t88-evidence" data-testid="t88-evidence" role="dialog" aria-label="Supporting trades">
      <div className="t88-ev-head">
        <strong>{evidence.title}</strong>
        <button className="t88-x" onClick={onClose} aria-label="Close evidence">
          ×
        </button>
      </div>
      <div className="t88-ev-sub">
        <SourceBadge source="feed" /> {new Date(evidence.from).toLocaleTimeString()} – {new Date(evidence.to).toLocaleTimeString()}
        {Number.isFinite(evidence.priceLow) && Number.isFinite(evidence.priceHigh) && evidence.trades.length > 0 && (
          <> · {fmtPrice(evidence.priceLow)} – {fmtPrice(evidence.priceHigh)}</>
        )}
      </div>
      {evidence.note ? (
        <div className="t88-ev-note" data-testid="t88-evidence-note">
          {evidence.note}
        </div>
      ) : (
        <>
          <div className="t88-ev-totals">
            <span className="t88-buy">Buyer-initiated {formatSize(evidence.buyVolume)}</span>
            <span className="t88-sell">Seller-initiated {formatSize(evidence.sellVolume)}</span>
            <span>{buyPct}% buys</span>
            <span className="t88-dim">{trades.length} trades</span>
          </div>
          <PriceResponse trades={trades} upTo={frame?.index ?? trades.length - 1} />
          <div className="t88-replay">
            <button onClick={() => setPlaying((p) => !p)} data-testid="t88-replay-btn">
              {playing ? "Pause" : frame?.done ? "Replay again" : "▶ Replay sequence"}
            </button>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Replay speed">
              <option value={1}>1×</option>
              <option value={4}>4×</option>
              <option value={16}>16×</option>
            </select>
            {frame && (
              <span className="t88-dim" data-testid="t88-replay-progress">
                {frame.index + 1}/{trades.length} · buy {formatSize(frame.buy)} / sell {formatSize(frame.sell)}
                {frame.price != null && ` · ${fmtPrice(frame.price)}`}
              </span>
            )}
          </div>
          <div className="t88-ev-cols">
            <div className="t88-ev-vap">
              <div className="t88-ev-label">Volume at price</div>
              {[...evidence.byPrice].reverse().map((r) => (
                <div key={r.price} className="t88-vap-row">
                  <span className="t88-vap-p">{fmtPrice(r.price)}</span>
                  <span className="t88-vap-bar">
                    <i className="t88-vap-b" style={{ width: `${(r.buy / maxRow) * 100}%` }} />
                    <i className="t88-vap-s" style={{ width: `${(r.sell / maxRow) * 100}%` }} />
                  </span>
                </div>
              ))}
            </div>
            <div className="t88-ev-trades">
              <div className="t88-ev-label">
                Trades {shown.length > rows.length && `(latest ${rows.length} of ${shown.length})`}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Aggressor</th>
                    <th>Price</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className={t.side === "buy" ? "t88-buy" : "t88-sell"}>
                      <td>{new Date(t.time).toLocaleTimeString([], { hour12: false })}.{String(t.time % 1000).padStart(3, "0")}</td>
                      <td>{t.side === "buy" ? "Buyer" : "Seller"}</td>
                      <td>{fmtPrice(t.price)}</td>
                      <td>{formatSize(t.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Tiny SVG price path of the sequence, with buy/sell dots and replay progress. */
function PriceResponse({ trades, upTo }: { trades: readonly Trade[]; upTo: number }) {
  if (trades.length < 2) return null;
  const W = 320;
  const H = 54;
  const t0 = trades[0].time;
  const t1 = trades[trades.length - 1].time || t0 + 1;
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of trades) {
    lo = Math.min(lo, t.price);
    hi = Math.max(hi, t.price);
  }
  const span = hi - lo || 1;
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (W - 8) + 4;
  const y = (p: number) => H - 4 - ((p - lo) / span) * (H - 8);
  const step = Math.max(1, Math.floor(trades.length / 400));
  const pts = trades.filter((_, i) => i % step === 0).map((t) => `${x(t.time).toFixed(1)},${y(t.price).toFixed(1)}`);
  const cur = trades[Math.max(0, Math.min(upTo, trades.length - 1))];
  return (
    <div className="t88-response">
      <div className="t88-ev-label">
        Price response {fmtPrice(trades[0].price)} → {fmtPrice(trades[trades.length - 1].price)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-label="Price response over the sequence">
        <polyline points={pts.join(" ")} fill="none" stroke="#8b949e" strokeWidth="1.2" />
        {upTo < trades.length - 1 && <line x1={x(cur.time)} x2={x(cur.time)} y1={0} y2={H} stroke="#58a6ff" strokeDasharray="3 2" />}
        <circle cx={x(cur.time)} cy={y(cur.price)} r={3.5} fill={cur.side === "buy" ? "#26a69a" : "#ef5350"} />
      </svg>
    </div>
  );
}
