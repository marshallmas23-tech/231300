/**
 * Browser-preview / E2E stand-in for the AI reply. Builds a valid 88 Trader
 * JSON analysis from the data block inside the prompt, so highlights land on
 * real candles. Never used inside the Tauri app.
 */
export function mockTrader88Analysis(prompt: string): string {
  const candleBlock = prompt.split("CANDLES (")[1]?.split("CANDIDATE LEVELS")[0] ?? "";
  const rows = candleBlock
    .split("\n")
    .map((l) => l.trim().split(",").map(Number))
    .filter((r) => r.length >= 5 && r.every(Number.isFinite));
  const levelBlock = prompt.split("CANDIDATE LEVELS (computed from the candles):")[1]?.split("FEED MEASUREMENTS")[0] ?? "";
  const levels = levelBlock
    .split("\n")
    .map((l) => parseFloat(l))
    .filter(Number.isFinite);
  const feedUsable = !prompt.includes("NO USABLE FEED");
  if (rows.length < 3) {
    return JSON.stringify({ screen_instrument: null, segments: [{ section: "context", source: "interpretation", text: "There isn't enough chart data loaded yet to explain the market." }] });
  }
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 6] ?? rows[0];
  const [lt, , , , lc] = last;
  const up = lc >= prev[4];
  const above = levels.filter((p) => p > lc).sort((a, b) => a - b)[0] ?? Math.max(...rows.map((r) => r[2]));
  const below = levels.filter((p) => p < lc).sort((a, b) => b - a)[0] ?? Math.min(...rows.map((r) => r[3]));
  const big = rows.slice(-20).reduce((a, r) => (r[2] - r[3] > a[2] - a[3] ? r : a), rows[rows.length - 1]);
  const fmt = (n: number) => n.toFixed(2);
  const segments = [
    { section: "context", source: "screen", text: `Your chart shows price ${up ? "grinding higher" : "drifting lower"} over the last few candles, now near ${fmt(lc)}.`, highlight: { kind: "candle", time: lt, label: "Now" } },
    { section: "context", source: "interpretation", text: "The widest recent candle marks where the last real push happened; one possible reading is that it set the current range.", highlight: { kind: "candle", time: big[0], label: "Widest candle" } },
    { section: "levels", source: "interpretation", text: `Overhead, ${fmt(above)} is the nearest level the chart has reacted to.`, highlight: { kind: "level", price: above, label: "Resistance" } },
    { section: "levels", source: "interpretation", text: `Underneath, ${fmt(below)} is the first support to watch.`, highlight: { kind: "level", price: below, label: "Support" } },
    { section: "entries", source: "interpretation", text: `One scenario: if price reclaims ${fmt(above)} and holds, a continuation long becomes the setup to study.`, highlight: { kind: "zone", low: Math.min(above, lc), high: above, from_time: rows[Math.max(0, rows.length - 10)][0], to_time: lt, label: "Reclaim zone" } },
    { section: "invalidation", source: "interpretation", text: `That idea is invalidated if price closes back below ${fmt(below)}.`, highlight: { kind: "level", price: below, label: "Invalidation" } },
  ];
  if (feedUsable) {
    const m = prompt.match(/buyer-initiated ([\d.,]+) vs seller-initiated ([\d.,]+) \((\d+)% buys\)/);
    if (m) {
      segments.push({ section: "observations", source: "feed", text: `The live feed shows ${m[3]}% buyer-initiated volume over the last 30 seconds.`, highlight: { kind: "zone", low: Math.min(lc, prev[4]), high: Math.max(lc, prev[4]) || lc + 1, from_time: rows[rows.length - 2][0], to_time: lt, label: "Last 30s" } } as never);
    }
  }
  segments.push({ section: "observations", source: "interpretation", text: "Practical note: wait for a candle close at the level rather than reacting to the first touch." } as never);
  return "```json\n" + JSON.stringify({ screen_instrument: { exchange: "Coinbase", symbol: "BTC-USD", timeframe: "1m" }, segments }) + "\n```";
}
