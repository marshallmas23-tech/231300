/**
 * ADA Trader interactive chart (canvas, no external chart library).
 *
 * - Candles with pan (drag) and zoom (wheel), crosshair + OHLC readout.
 * - Highlights (candle / level / zone) drawn from the assistant's segments;
 *   the active one is emphasised. Every highlight — and every candle — is
 *   clickable to inspect the supporting trades.
 * - Replay marker (time line + price dot) while a sequence is replaying.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Candle, Highlight, Level } from "../types";
import { fmtPrice } from "../pressure";
import { confirmedSwings, momentumRibbon } from "../levels";

export interface ChartProps {
  candles: readonly Candle[];
  intervalMs: number;
  levels: readonly Level[];
  /** All highlights from the current answer (drawn faintly). */
  highlights: readonly Highlight[];
  /** The highlight being spoken / inspected (drawn strongly). */
  active: Highlight | null;
  replay?: { time: number; price: number | null } | null;
  onHighlightClick?(h: Highlight): void;
}

const AXIS_W = 74;
const TIME_H = 22;
const COLORS = {
  bg: "#0d1117",
  grid: "rgba(255,255,255,0.05)",
  text: "#8b949e",
  up: "#26a69a",
  down: "#ef5350",
  level: "rgba(201,209,217,0.25)",
  hl: "#f5c542",
  hlFill: "rgba(245,197,66,0.14)",
  hlFaint: "rgba(245,197,66,0.38)",
  replay: "#58a6ff",
};

interface HitBox {
  h: Highlight;
  x: number;
  y: number;
  w: number;
  h2: number;
}

export function hlKey(h: Highlight | null | undefined): string {
  if (!h) return "";
  if (h.kind === "candle") return `c:${h.time}`;
  if (h.kind === "level") return `l:${h.price}`;
  return `z:${h.low}:${h.high}:${h.fromTime ?? ""}:${h.toTime ?? ""}`;
}

const RISING = "#20edbb";
const FALLING = "#ff495a";

export function IndicatorLegend() {
  return (
    <div title="Momentum compares the 9- and 21-candle exponential moving averages.">
      <span style={{ color: RISING }}>↶ Swing low</span> · <span style={{ color: FALLING }}>↷ Swing high</span>
      {" · Arrows confirmed two closes later · Ribbon: 9/21 EMA momentum"}
    </div>
  );
}

function drawReversal(g: CanvasRenderingContext2D, x: number, tip: number, high: boolean, scale: number) {
  const color = high ? FALLING : RISING;
  g.save();
  g.translate(x, tip);
  g.scale(scale, high ? scale : -scale);
  g.shadowColor = color;
  g.shadowBlur = 9;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(-9, -22, 18, 18, 5);
  g.moveTo(-4, -5);
  g.lineTo(0, 0);
  g.lineTo(4, -5);
  g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = "#09131c";
  g.lineWidth = 2;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(-4, -10);
  g.lineTo(-4, -14);
  g.bezierCurveTo(-4, -20, 3, -20, 3, -14);
  g.lineTo(3, -9);
  g.moveTo(0, -12);
  g.lineTo(3, -9);
  g.lineTo(6, -12);
  g.stroke();
  g.restore();
}

export function Chart(props: ChartProps) {
  const { candles, intervalMs, levels, highlights, active, replay, onHighlightClick } = props;
  const ribbon = useMemo(() => momentumRibbon(candles), [candles]);
  const swings = useMemo(() => confirmedSwings(candles), [candles]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 480 });
  const [count, setCount] = useState(90);
  const [offset, setOffset] = useState(0); // candles hidden on the right (pan)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; offset: number; moved: boolean } | null>(null);
  const hitsRef = useRef<HitBox[]>([]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(160, e.contentRect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // When the assistant highlights something off-screen, bring it into view.
  useEffect(() => {
    if (!active || candles.length === 0) return;
    const t = active.kind === "candle" ? active.time : active.kind === "zone" ? active.fromTime : undefined;
    if (t == null) return;
    const idx = candles.findIndex((c) => c.time === t);
    if (idx < 0) return;
    const end = candles.length - offset;
    const start = end - count;
    if (idx < start || idx >= end) setOffset(Math.max(0, candles.length - idx - Math.floor(count / 2)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlKey(active)]);

  const view = useMemo(() => {
    const end = Math.max(0, candles.length - offset);
    const start = Math.max(0, end - count);
    const vis = candles.slice(start, end);
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of vis) {
      lo = Math.min(lo, c.low);
      hi = Math.max(hi, c.high);
    }
    // Make sure active level/zone stays on scale.
    for (const h of [active, ...highlights]) {
      if (!h) continue;
      if (h.kind === "level") {
        lo = Math.min(lo, h.price);
        hi = Math.max(hi, h.price);
      } else if (h.kind === "zone") {
        lo = Math.min(lo, h.low);
        hi = Math.max(hi, h.high);
      }
    }
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.001 || 1;
    return { vis, start, lo: lo - pad, hi: hi + pad };
  }, [candles, offset, count, active, highlights]);

  const plotW = size.w - AXIS_W;
  const plotH = size.h - TIME_H;
  const slot = plotW / Math.max(count, 1);
  const y = useCallback((p: number) => plotH - ((p - view.lo) / (view.hi - view.lo)) * plotH, [plotH, view]);
  const priceAt = (py: number) => view.lo + ((plotH - py) / plotH) * (view.hi - view.lo);
  const xOfIndex = (i: number) => (i - view.start + (count - view.vis.length)) * slot + slot / 2;
  const xOfTime = (t: number) => {
    const first = view.vis[0]?.time ?? 0;
    return xOfIndex(view.start + (t - first) / intervalMs);
  };

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    cv.style.width = `${size.w}px`;
    cv.style.height = `${size.h}px`;
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, size.w, size.h);
    g.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
    const hits: HitBox[] = [];

    // Grid + price axis.
    const ticks = 6;
    g.fillStyle = COLORS.text;
    g.textAlign = "left";
    g.textBaseline = "middle";
    for (let i = 0; i <= ticks; i++) {
      const p = view.lo + ((view.hi - view.lo) * i) / ticks;
      const yy = y(p);
      g.strokeStyle = COLORS.grid;
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(plotW, yy);
      g.stroke();
      if (yy > 8 && yy < plotH - 4) g.fillText(fmtPrice(p), plotW + 6, yy);
    }

    // Time axis labels.
    g.textAlign = "center";
    g.textBaseline = "top";
    const every = Math.max(1, Math.ceil(70 / slot));
    view.vis.forEach((c, i) => {
      if ((view.start + i) % every !== 0) return;
      const xx = xOfIndex(view.start + i);
      g.fillText(new Date(c.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), xx, plotH + 5);
    });

    // Computed levels (faint dashed).
    g.setLineDash([3, 4]);
    for (const l of levels) {
      const yy = y(l.price);
      if (yy < 0 || yy > plotH) continue;
      g.strokeStyle = COLORS.level;
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(plotW, yy);
      g.stroke();
    }
    g.setLineDash([]);

    // Use full-history averages so panning and zooming never change the signal.
    g.save();
    g.beginPath();
    g.rect(0, 0, plotW, plotH);
    g.clip();
    const end = view.start + view.vis.length;
    for (let i = view.start; i < end;) {
      const direction = ribbon[i].direction;
      const first = i++;
      while (i < end && ribbon[i].direction === direction) i++;
      if (!direction) continue;
      const color = direction > 0 ? RISING : FALLING;
      const band = new Path2D();
      const edge = new Path2D();
      for (let j = first; j < i; j++) {
        const x = xOfIndex(j);
        const top = y(ribbon[j].fast);
        if (j === first) {
          band.moveTo(x - slot / 2, top);
          edge.moveTo(x - slot / 2, top);
        }
        band.lineTo(x, top);
        edge.lineTo(x, top);
      }
      const right = xOfIndex(i - 1) + slot / 2;
      band.lineTo(right, y(ribbon[i - 1].fast));
      edge.lineTo(right, y(ribbon[i - 1].fast));
      band.lineTo(right, y(ribbon[i - 1].slow));
      for (let j = i - 1; j >= first; j--) band.lineTo(xOfIndex(j), y(ribbon[j].slow));
      band.lineTo(xOfIndex(first) - slot / 2, y(ribbon[first].slow));
      band.closePath();
      g.shadowColor = color;
      g.shadowBlur = 10;
      g.fillStyle = color + "42";
      g.fill(band);
      g.strokeStyle = color + "aa";
      g.stroke(edge);
    }
    g.restore();

    // Candles.
    const bodyW = Math.max(1, slot * 0.66);
    view.vis.forEach((c, i) => {
      const xx = xOfIndex(view.start + i);
      const upC = c.close >= c.open;
      g.strokeStyle = g.fillStyle = upC ? COLORS.up : COLORS.down;
      if (replay && c.time > replay.time) g.globalAlpha = 0.25;
      g.beginPath();
      g.moveTo(xx, y(c.high));
      g.lineTo(xx, y(c.low));
      g.stroke();
      const top = y(Math.max(c.open, c.close));
      const bh = Math.max(1, Math.abs(y(c.open) - y(c.close)));
      g.fillRect(xx - bodyW / 2, top, bodyW, bh);
      g.globalAlpha = 1;
    });

    for (const swing of swings) {
      // Candles occupy consecutive slots even across trading-session gaps.
      const index = view.vis.findIndex((candle) => candle.time === swing.time);
      if (index < 0) continue;
      const x = xOfIndex(view.start + index);
      const isHigh = swing.kind === "swing_high";
      const scale = Math.min(1, Math.max(0.58, slot / 8));
      const margin = 22 * scale + 2;
      const tip = isHigh ? Math.max(margin, y(swing.price) - 5) : Math.min(plotH - margin, y(swing.price) + 5);
      drawReversal(g, Math.max(10, Math.min(plotW - 10, x)), tip, isHigh, scale);
    }

    // Highlights: faint for the answer, strong for the active one.
    const activeKey = hlKey(active);
    const all = [...highlights];
    if (active && !all.some((h) => hlKey(h) === activeKey)) all.push(active);
    for (const h of all) {
      const strong = hlKey(h) === activeKey;
      g.strokeStyle = strong ? COLORS.hl : COLORS.hlFaint;
      g.lineWidth = strong ? 2 : 1;
      let box: { x: number; y: number; w: number; h: number } | null = null;
      if (h.kind === "candle") {
        const c = view.vis.find((v) => v.time === h.time);
        if (!c) continue;
        const xx = xOfTime(h.time);
        box = { x: xx - slot * 0.7, y: y(c.high) - 6, w: slot * 1.4, h: y(c.low) - y(c.high) + 12 };
        if (strong) {
          g.fillStyle = COLORS.hlFill;
          g.fillRect(box.x, box.y, box.w, box.h);
        }
        g.strokeRect(box.x, box.y, box.w, box.h);
      } else if (h.kind === "level") {
        const yy = y(h.price);
        g.setLineDash(strong ? [] : [6, 4]);
        g.beginPath();
        g.moveTo(0, yy);
        g.lineTo(plotW, yy);
        g.stroke();
        g.setLineDash([]);
        box = { x: 0, y: yy - 6, w: plotW, h: 12 };
        if (strong) {
          g.fillStyle = COLORS.hl;
          g.fillRect(plotW, yy - 9, AXIS_W, 18);
          g.fillStyle = "#111";
          g.textAlign = "left";
          g.textBaseline = "middle";
          g.fillText(fmtPrice(h.price), plotW + 6, yy);
        }
      } else {
        const x0 = h.fromTime != null ? xOfTime(h.fromTime) - slot / 2 : 0;
        const x1 = h.toTime != null ? xOfTime(h.toTime) + slot / 2 : plotW;
        const y0 = y(h.high);
        const y1 = y(h.low);
        box = { x: Math.max(0, x0), y: y0, w: Math.max(4, Math.min(plotW, x1) - Math.max(0, x0)), h: Math.max(4, y1 - y0) };
        g.fillStyle = strong ? COLORS.hlFill : "rgba(245,197,66,0.05)";
        g.fillRect(box.x, box.y, box.w, box.h);
        g.strokeRect(box.x, box.y, box.w, box.h);
      }
      g.lineWidth = 1;
      if (box && h.label) {
        g.font = strong ? "bold 12px system-ui, sans-serif" : "11px system-ui, sans-serif";
        g.textAlign = "left";
        g.textBaseline = "bottom";
        const tw = g.measureText(h.label).width + 10;
        const lx = Math.min(Math.max(2, box.x + 2), plotW - tw - 2);
        const ly = Math.max(16, box.y - 2);
        g.fillStyle = strong ? COLORS.hl : "rgba(245,197,66,0.6)";
        g.fillRect(lx, ly - 15, tw, 15);
        g.fillStyle = "#111";
        g.fillText(h.label, lx + 5, ly - 1);
        g.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
      }
      if (box) hits.push({ h, x: box.x, y: box.y, w: box.w, h2: box.h });
    }

    // Replay marker.
    if (replay) {
      const xx = xOfTime(Math.floor(replay.time / intervalMs) * intervalMs);
      g.strokeStyle = COLORS.replay;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, plotH);
      g.stroke();
      g.setLineDash([]);
      if (replay.price != null) {
        g.fillStyle = COLORS.replay;
        g.beginPath();
        g.arc(xx, y(replay.price), 5, 0, Math.PI * 2);
        g.fill();
      }
    }

    // Crosshair.
    if (hover && hover.x < plotW && hover.y < plotH) {
      g.strokeStyle = "rgba(255,255,255,0.25)";
      g.beginPath();
      g.moveTo(hover.x, 0);
      g.lineTo(hover.x, plotH);
      g.moveTo(0, hover.y);
      g.lineTo(plotW, hover.y);
      g.stroke();
      g.fillStyle = "#30363d";
      g.fillRect(plotW, hover.y - 9, AXIS_W, 18);
      g.fillStyle = "#e6edf3";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(fmtPrice(priceAt(hover.y)), plotW + 6, hover.y);
    }
    hitsRef.current = hits;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, view, levels, highlights, active, replay, swings, ribbon, hover, slot]);

  const candleAt = (px: number): Candle | undefined => {
    const i = Math.floor(px / slot) - (count - view.vis.length);
    return view.vis[i];
  };

  const hoverCandle = hover ? candleAt(hover.x) : undefined;

  const handleClick = (px: number, py: number) => {
    if (!onHighlightClick) return;
    // Prefer the smallest highlight box under the cursor (strong ones first).
    const hit = hitsRef.current
      .filter((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h2)
      .sort((a, b) => a.w * a.h2 - b.w * b.h2)[0];
    if (hit) return onHighlightClick(hit.h);
    const c = candleAt(px);
    if (c && px < plotW && py < plotH) onHighlightClick({ kind: "candle", time: c.time });
  };

  return (
    <div className="t88-chart" ref={wrapRef} data-testid="t88-chart">
      <canvas
        ref={canvasRef}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const p = { x: e.clientX - r.left, y: e.clientY - r.top };
          setHover(p);
          if (drag.current) {
            const dx = p.x - drag.current.x;
            if (Math.abs(dx) > 3) drag.current.moved = true;
            setOffset(Math.max(0, Math.min(candles.length - 10, Math.round(drag.current.offset + dx / slot))));
          }
        }}
        onMouseLeave={() => {
          setHover(null);
          drag.current = null;
        }}
        onMouseDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = { x: e.clientX - r.left, offset, moved: false };
        }}
        onMouseUp={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const wasDrag = drag.current?.moved;
          drag.current = null;
          if (!wasDrag) handleClick(e.clientX - r.left, e.clientY - r.top);
        }}
        onWheel={(e) => {
          setCount((c) => Math.max(20, Math.min(300, Math.round(c * (e.deltaY > 0 ? 1.12 : 0.89)))));
        }}
        onDoubleClick={() => {
          setOffset(0);
          setCount(90);
        }}
      />
      {hoverCandle && (
        <div className="t88-ohlc">
          {new Date(hoverCandle.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · start{" "}
          {fmtPrice(hoverCandle.open)} · high {fmtPrice(hoverCandle.high)} · low {fmtPrice(hoverCandle.low)} · end{" "}
          {fmtPrice(hoverCandle.close)}
          {hoverCandle.buyVolume + hoverCandle.sellVolume > 0 && (
            <>
              {" "}
              · <span className="t88-buy">buyers {hoverCandle.buyVolume.toFixed(3)}</span> /{" "}
              <span className="t88-sell">sellers {hoverCandle.sellVolume.toFixed(3)}</span>
            </>
          )}
        </div>
      )}
      {offset > 0 && (
        <button className="t88-live-btn" onClick={() => setOffset(0)}>
          Jump to now ▸
        </button>
      )}
    </div>
  );
}
