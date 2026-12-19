/**
 * ADA Trader side panels: pressure meter, explanation (labelled segments),
 * evidence drawer with trade list + replay.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { PressureReading } from "../pressure";
import { baseUnit, fmtMoney, fmtPrice, formatSize } from "../pressure";
import type { Evidence } from "../evidence";
import { replayFrame } from "../evidence";
import type { Highlight, Segment, SegmentSection, SegmentSource, Trade } from "../types";
import { DEMO_MODE, type Turn } from "../useTrader88";

export const SOURCE_LABEL: Record<SegmentSource, string> = {
  screen: "Seen on your chart",
  feed: "Trade data",
  interpretation: "Best guess",
};
export const SOURCE_HINT: Record<SegmentSource, string> = {
  screen: DEMO_MODE ? "Shown on the practice chart." : "I saw this on your trading screen.",
  feed: DEMO_MODE ? "Counted from simulated trades." : "Counted from real trades as they happen.",
  interpretation: "My best guess. It could be wrong.",
};
const SECTION_LABEL: Record<SegmentSection, string> = {
  context: "What's happening now",
  levels: "Prices to watch",
  entries: "Possible setups (ideas, not advice)",
  invalidation: "Signs the idea is wrong",
  observations: "Tips",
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
  ok: DEMO_MODE ? "Simulated" : "Live",
  unavailable: "Not available",
  mismatch: "Doesn't match your chart",
  stale: "Delayed",
  low_activity: "Too quiet to tell",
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
      title="Click to see the trades behind this and play back how the price moved"
    >
      <div className="t88-meter-head">
        <span className="t88-meter-title">Buyers vs. sellers · last {secs} seconds</span>
        <span className={`t88-chip t88-chip-${reading.status}`}>{STATUS_LABEL[reading.status]}</span>
        {shiftRecent && ok && <span className="t88-chip t88-chip-shift">Just changed</span>}
      </div>
      <div className={`t88-meter-bar ${ok ? "" : "t88-meter-bar-off"}`} aria-label={`Buyers ${pct}%, sellers ${100 - pct}%`}>
        <div className="t88-meter-buy" style={{ width: `${ok ? pct : 50}%` }} />
        <div className="t88-meter-sell" style={{ width: `${ok ? 100 - pct : 50}%` }} />
      </div>
      {reading.status === "ok" || reading.status === "low_activity" ? (
        <div className="t88-meter-nums">
          <span className="t88-buy">
            Buyers {pct}% · {formatSize(reading.buyVolume)} {baseUnit(symbol)}
          </span>
          <span className="t88-sell">
            Sellers {100 - pct}% · {formatSize(reading.sellVolume)} {baseUnit(symbol)}
          </span>
          <span className={chg == null ? "" : chg > 0 ? "t88-buy" : chg < 0 ? "t88-sell" : ""}>
            {chg == null || chg === 0
              ? "Price didn't change"
              : `Price ${chg > 0 ? "up" : "down"} ${fmtMoney(Math.abs(chg), symbol)}`}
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
        <SourceBadge source="feed" /> {DEMO_MODE ? <>Simulated {symbol} trades for practice.</> : <>From real Coinbase {symbol} trades. It shows what just happened, not what will happen next.</>}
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
          Ask a question out loud, like <em>"What's happening on this chart?"</em> You can also type it. ADA Trader looks at
          your trading screen, explains it in plain words, and marks each spot on this chart as it talks.
        </p>
        <Legend />
        <Glossary />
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
      <Glossary />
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
          <button className="t88-link" onClick={() => onReplay(turn.segments)} title="Hear this answer again">
            ↻ Hear it again
          </button>
        )}
      </div>
      <div className="t88-turn-meta">
        {DEMO_MODE ? "Practice answer based on simulated data." : turn.local && (turn.drawingChart || turn.candleAnswer)
          ? "Calculated locally from chart candles."
          : turn.local
          ? "Based on live trades only."
          : turn.drawingChart
            ? "ADA Trader chart"
            : turn.error ? "Question could not be processed." : turn.screenSource === "tracked"
            ? "I looked at your trading app."
            : turn.screenSource === "screens"
              ? "I looked at your whole screen."
              : "I couldn't see your screen, so I used the chart only."}
        {turn.fallback && turn.segments.length > 0 && " The answer came back in an odd format, so it's all marked as a best guess."}
      </div>
      {turn.error && <div className="t88-error">Sorry, I couldn't get an answer. ({turn.error})</div>}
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
                <span className="t88-dim" title="This claim couldn't be checked against live trades or your screen">
                  {" "}
                  (couldn't be checked)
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
  return "area";
}

/** Plain definitions for the few trading words the app can't avoid. */
const GLOSSARY: [string, string][] = [
  ["Candle", "One bar on the chart. It shows where the price started, ended, and how high and low it went in that time."],
  ["Green / red candle", "Green means the price ended higher than it started. Red means it ended lower."],
  ["Price floor (support)", "A price where buyers stepped in before and stopped a drop."],
  ["Price ceiling (resistance)", "A price where sellers stepped in before and stopped a rise."],
  ["Buyers pushed", "Someone wanted to buy right away, so they paid the asking price. This tends to push the price up."],
  ["Sellers pushed", "Someone wanted to sell right away, so they took the best offer. This tends to push the price down."],
  ["Absorption", "Lots of pushing on one side, but the price barely moves. Someone on the other side may be quietly taking it all."],
  ["Setup", "A possible trade idea and the price that would prove it wrong. It's not advice to buy or sell."],
];

export function Glossary() {
  return (
    <details className="t88-glossary" data-testid="t88-glossary">
      <summary>New to this? What the words mean</summary>
      <dl>
        {GLOSSARY.map(([term, def]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{def}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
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
  const elapsedRef = useRef(0);
  const raf = useRef<number | null>(null);
  const trades = evidence.trades;

  useEffect(() => {
    setPlaying(false);
    elapsedRef.current = 0;
    setFrame(null);
    onReplayFrame(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evidence]);

  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    const loop = () => {
      const now = performance.now();
      elapsedRef.current += (now - previous) * speed;
      previous = now;
      const f = replayFrame(trades, elapsedRef.current, 1);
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
    <div className="t88-evidence" data-testid="t88-evidence" role="dialog" aria-label="Trades behind this">
      <div className="t88-ev-head">
        <strong>{evidence.title}</strong>
        <button className="t88-x" onClick={onClose} aria-label="Close">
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
            <span className="t88-buy">Buyers pushed {formatSize(evidence.buyVolume)}</span>
            <span className="t88-sell">Sellers pushed {formatSize(evidence.sellVolume)}</span>
            <span>{buyPct}% buyers</span>
            <span className="t88-dim">{trades.length} trades</span>
          </div>
          <PriceResponse trades={trades} upTo={frame?.index ?? trades.length - 1} />
          <div className="t88-replay">
            <button onClick={() => {
              if (frame?.done) elapsedRef.current = 0;
              setPlaying((p) => !p);
            }} data-testid="t88-replay-btn">
              {playing ? "Pause" : frame?.done ? "Play again" : frame ? "Resume" : "▶ Play it back"}
            </button>
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
              <option value={1}>Real speed</option>
              <option value={4}>4× faster</option>
              <option value={16}>16× faster</option>
            </select>
            {frame && (
              <span className="t88-dim" data-testid="t88-replay-progress">
                Trade {frame.index + 1} of {trades.length} · buyers {formatSize(frame.buy)} / sellers {formatSize(frame.sell)}
                {frame.price != null && ` · ${fmtPrice(frame.price)}`}
              </span>
            )}
          </div>
          <div className="t88-ev-cols">
            <div className="t88-ev-vap">
              <div className="t88-ev-label">How much traded at each price</div>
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
                Each trade {shown.length > rows.length && `(newest ${rows.length} of ${shown.length})`}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Who pushed</th>
                    <th>Price</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className={t.side === "buy" ? "t88-buy" : "t88-sell"}>
                      <td>{new Date(t.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}</td>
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
        How the price moved: {fmtPrice(trades[0].price)} → {fmtPrice(trades[trades.length - 1].price)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} aria-label="How the price moved during these trades">
        <polyline points={pts.join(" ")} fill="none" stroke="#8b949e" strokeWidth="1.2" />
        {upTo < trades.length - 1 && <line x1={x(cur.time)} x2={x(cur.time)} y1={0} y2={H} stroke="#58a6ff" strokeDasharray="3 2" />}
        <circle cx={x(cur.time)} cy={y(cur.price)} r={3.5} fill={cur.side === "buy" ? "#26a69a" : "#ef5350"} />
      </svg>
    </div>
  );
}
