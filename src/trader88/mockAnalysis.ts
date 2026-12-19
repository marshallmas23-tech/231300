/**
 * Browser-preview / E2E stand-in for the AI reply. Builds a valid ADA Trader
 * JSON analysis from the data block inside the prompt, so highlights land on
 * real candles. Never used inside the Tauri app.
 */
/** What the simulated "user's screen" shows (tests can set window.__t88DemoScreen). */
function demoScreen(prompt: string): Record<string, unknown> {
  const seeded = (globalThis as { __t88DemoScreen?: Record<string, unknown> }).__t88DemoScreen;
  if (seeded) return seeded;
  const m = prompt.match(/^ADA CHART: (\S+) (\S+), (\d+)-second candles, last price (\d+(?:\.\d+)?)/m);
  return m ? { exchange: m[1], symbol: m[2], timeframe: `${Number(m[3]) / 60}m`, price: Number(m[4]) } : {};
}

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
    return JSON.stringify({ screen_instrument: null, segments: [{ section: "context", source: "interpretation", text: "The chart hasn't loaded enough yet. Try again in a moment." }] });
  }
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 6] ?? rows[0];
  const [lt, , , , lc] = last;
  const up = lc >= prev[4];
  const above = levels.filter((p) => p > lc).sort((a, b) => a - b)[0] ?? Math.max(...rows.map((r) => r[2]));
  const below = levels.filter((p) => p < lc).sort((a, b) => b - a)[0] ?? Math.min(...rows.map((r) => r[3]));
  const big = rows.slice(-20).reduce((a, r) => (r[2] - r[3] > a[2] - a[3] ? r : a), rows[rows.length - 1]);
  const fmt = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const question = prompt.match(/^USER QUESTION: (.*)$/m)?.[1] ?? "";
  if (/\b(read|understand|teach|walk me through|explain)\b/i.test(question) && /\b(charts?|candles?|candlesticks?)\b/i.test(question) && !/\b(draw|support|resistance|levels?)\b/i.test(question)) {
    // The newest candle can still change. Use the one immediately before it.
    const [time, open, high, low, close] = rows[rows.length - 2];
    const direction = close > open ? "closed higher (green)" : close < open ? "closed lower (red)" : "closed where it opened";
    return JSON.stringify({
      screen_instrument: demoScreen(prompt),
      segments: [
        { section: "context", source: "screen", text: "Read from left to right. Each candle covers one time interval. Start with the highlighted candle, just before the newest one.", highlight: { kind: "candle", time, label: "Start here" } },
        { section: "context", source: "screen", text: "The thick body shows where price opened and closed. This candle opened at " + fmt(open) + " and " + direction + " at " + fmt(close) + ".", highlight: { kind: "candle", time, label: "Open and close" } },
        { section: "context", source: "screen", text: "The thin lines are called wicks. The top marks the high of " + fmt(high) + " and the bottom marks the low of " + fmt(low) + ".", highlight: { kind: "candle", time, label: "High and low" } },
        { section: "observations", source: "interpretation", text: "Now try the next candle. Is its price above or below where it opened? Its color can still change until the interval ends.", highlight: { kind: "candle", time: lt, label: "Your turn" } },
      ],
    });
  }
  const segments = [
    { section: "context", source: "screen", text: `Your chart shows the price ${up ? "slowly going up" : "slowly going down"} over the last few minutes. It is now near ${fmt(lc)}.`, highlight: { kind: "candle", time: lt, label: "Now" } },
    { section: "context", source: "interpretation", text: "This tall candle is where the last big move happened. One possible reason it matters: it may have set the range the price is stuck in now.", highlight: { kind: "candle", time: big[0], label: "Big move" } },
    { section: "levels", source: "interpretation", text: `Above the price, ${fmt(above)} is a price ceiling. That means sellers stepped in there before.`, highlight: { kind: "level", price: above, label: "Price ceiling" } },
    { section: "levels", source: "interpretation", text: `Below the price, ${fmt(below)} is a price floor. That means buyers stepped in there before.`, highlight: { kind: "level", price: below, label: "Price floor" } },
    { section: "entries", source: "interpretation", text: `One possible setup: if the price climbs back above ${fmt(above)} and stays there, it could keep going up.`, highlight: { kind: "zone", low: Math.min(above, lc), high: above, from_time: rows[Math.max(0, rows.length - 10)][0], to_time: lt, label: "Watch area" } },
    { section: "invalidation", source: "interpretation", text: `That idea is wrong if a candle closes below ${fmt(below)}.`, highlight: { kind: "level", price: below, label: "Idea fails here" } },
  ];
  if (feedUsable) {
    const m = prompt.match(/That is (\d+)% buyers/);
    if (m) {
      segments.push({ section: "observations", source: "feed", text: `Simulated trades show buyers made ${m[1]}% of the pushing in the last 30 seconds.`, highlight: { kind: "zone", low: Math.min(lc, prev[4]), high: Math.max(lc, prev[4]) || lc + 1, from_time: rows[rows.length - 2][0], to_time: lt, label: "Last 30 seconds" } } as never);
    }
  }
  segments.push({ section: "observations", source: "interpretation", text: "Tip: wait for a candle to finish at that price. Don't react to the first touch." } as never);
  return "```json\n" + JSON.stringify({ screen_instrument: demoScreen(prompt), segments }) + "\n```";
}
