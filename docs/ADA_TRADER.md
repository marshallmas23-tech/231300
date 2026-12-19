# ADA Trader — optional analysis mode

ADA Trader is an **optional, analysis-only** mode for ClickyX. It never places, modifies or cancels orders, and its AI call never executes ClickyX's click/guidance tags. With the mode **off (the default)** ClickyX behaves exactly as before.

## How to try it

### Standard ClickyX (mode off)
Nothing to do. The mode is off by default. The only visible addition is an **ADA Trader (optional)** card at the bottom of **Settings › General**, with its checkbox unchecked. No palette entry, no window, no feed, no extra capture.

### ADA Trader mode
1. In ClickyX, set an AI provider that supports images (Settings › AI Providers). Optionally set a TTS voice (Settings › Voice). Without a TTS key, explanations still appear as synchronized captions.
2. Go to **Settings › General › ADA Trader**, tick **Enable ADA Trader mode**, and pick the Coinbase instrument that matches your chart (default `BTC-USD`).
3. Click **Open ADA Trader window**, or use the command palette (Ctrl/Cmd+K → "Open ADA Trader").
4. Keep your live chart open in your usual trading app. Look at it, then ask:
   - **Voice:** hold **Hold to ask** in the ADA Trader window, use ClickyX's push-to-talk hotkey, or speak in always-on mode.
   - **Typed:** use the text box under the button.
5. ADA Trader captures the trading app you were last focused on (through ClickyX's auto-capture tracking), explains it out loud section by section, and highlights each candle, level or zone on its own chart as it speaks.
6. Click any highlight, candle or explanation line to see the supporting trades. Press **▶ Replay sequence** to step through them.
7. Click the **buyers vs. sellers meter** (the pressure meter) to see the last 30 s breakdown, highlight that window on the chart, and replay the price response.

Select **Analyze chart & draw levels** to review the candles on ADA Trader's own chart. The assistant explains the trend and marks support and resistance with price lines or zones. This action uses the selected Coinbase market and candle size without capturing the broker window. **Clear AI drawings** removes those marks. For a stock or other chart in your broker window, use the voice or text question instead.

Browser preview (no desktop app): `npm run dev`, then open `http://localhost:1420/trader88.html`. It uses simulated data in Coinbase's real message format and a mocked AI reply. The window is labelled "Browser preview — simulated data".

## IBKR stock chart prototype

1. Install Python and the Python client from the [official TWS API download](https://interactivebrokers.github.io/), following IBKR's installation instructions. The connector imports the official `ibapi` package.
2. Sign in to Trader Workstation or IB Gateway with eligible U.S. stock market data. In its API settings, enable socket clients, keep **Read-Only API** enabled, restrict connections to your own computer, and note the socket port.
3. From the repository root, run `python scripts/ibkr_candles.py AAPL --tws-port 7497`. Use the configured port if different. Start the connector with a different ticker to switch symbols, or add `--extended-hours` to include those sessions.
4. In the desktop ADA Trader window, select **IBKR stocks**. The stock chart displays one-minute trade bars with high and low markers. A swing is confirmed only when two later candles have closed. The connector requests IBKR's one-minute history with live updates and keeps the current bar separate from swing confirmation.

The connector serves only the selected symbol's candles on this computer. It has no account or order actions. The stock chart works beside your broker window and continues updating when that window is covered. In browser practice mode, the stock view uses simulated bars. At market close or when data stops arriving, the chart retains the last received bars and shows the connection status.

## Plain language
All ADA Trader text is written for an average American adult, at about a 6th–8th grade reading level or easier.
- **Labels:** "Buyers vs. sellers", "Buyers pushed / Sellers pushed", "Price floor / Price ceiling", "Signs the idea is wrong", "Live trades: On / Delayed".
- **Source badges:** **Seen on your chart** (screen), **Trade data** (feed), **Best guess** (interpretation).
- **AI answers:** the prompt asks for short sentences and everyday words. Any trading word that can't be avoided gets a short explanation.
- **Glossary:** a "New to this? What the words mean" guide defines the few terms that remain (candle, support, resistance, absorption, setup).
- **Measured level:** Flesch-Kincaid grade ≈ 3 across the window text, generated messages and settings card (it was ≈ 7–9 before). A scan of everything visible finds no jargon.
- **Guard tests:** `pressure.test.ts` checks that meter messages contain no jargon and keep sentences at 25 words or fewer.

## What each milestone does

| Milestone | Behavior |
|---|---|
| 1 · Two views | Your chart stays in your app. The ADA Trader window has an interactive canvas chart of the same instrument (pan, zoom, crosshair, levels). Each explanation covers what's happening, levels to watch, conditional entry scenarios, what would invalidate them, and practical observations. Speech and highlights advance together, one sentence at a time. |
| 2 · Live trade feed | Coinbase Exchange public `matches` WebSocket for one instrument. It uses each trade's price, size, timestamp and aggressor (Coinbase's `side` is the maker side, so the aggressor is the opposite). The trade evidence panel shows buyer/seller-initiated volume at each price. Highlights are clickable, with a trade list and replay. Each statement is labelled **Screen**, **Feed** or **Interpretation**. The parser re-labels "Feed" claims when the feed isn't usable, and "Screen" claims when no screenshot was attached. Stale, unsupported or mismatched feeds fall back to screen-based explanations. |
| 3 · Pressure meter | A rolling 30 s window shows buyer- vs seller-initiated volume plus the price change over the same window. It is labelled "Recent trade activity". It shows explicit states for unavailable, mismatch, stale (no messages for 10 s) and low activity (fewer than 8 trades). Shifts are flagged and can be announced. When aggressive buying dominates while price stalls, it shows both measurements and calls seller absorption *one possible interpretation*. |

## Which data answers a question

ADA Trader uses data in this order, for typed questions, voice, "Analyze chart & draw levels", candle and buyers/sellers answers, the Momentum indicators and possible-entry ideas (`src/trader88/sources.ts`):

1. **Connected broker** (local IBKR connector) — only when its stock is the one on your screen.
2. **Your trading screen** — a screenshot, read by your AI provider (market, exchange, candle size, last price).
3. **ADA's own chart** (Coinbase) — only when market, exchange, candle size **and** price all match your screen (price within 1%).

If your screen shows AAPL on 5-minute IBKR candles, ADA never answers from its 1-minute Coinbase chart: it says what it sees on each side, answers from your screen, draws nothing on its own chart, and leaves Coinbase trade numbers out. Candle questions and "draw levels" are refused until ADA's chart matches (a banner offers to switch ADA's candle size or market). When ADA can't confirm a match — it hasn't seen your screen in the last 3 minutes, or couldn't read the candle size or price — it says so first and explains what data it can see. Without an AI provider ADA can't read your screen, so it can't confirm a match.

Browser preview: `window.dispatchEvent(new CustomEvent("t88-demo-screen", { detail: { exchange: "IBKR", symbol: "AAPL", timeframe: "5m", price: 190 } }))` simulates what your screen shows.

## Chart ↔ feed matching
The model reports the exchange, symbol and timeframe it can read on your screen. `matchInstrument` normalizes spellings (`COINBASE:BTCUSD`, `BTC/USD`, `XBTUSD`, perpetual suffixes) and returns:
- **matched** — exchange and symbol both read and equal.
- **unverified** — nothing contradicts, but the exchange or symbol couldn't be read.
- **mismatch** — a different exchange or symbol. Feed numbers are withheld from explanations, the meter shows "Feed doesn't match chart", and a banner offers to switch ADA Trader to the matching Coinbase product when one exists.

## Files
- `src/trader88/` — core logic (`coinbase`, `tape`, `pressure`, `levels`, `instrument`, `prompt`, `response`, `evidence`, `speech`, `screenTracker`, `settings`, `shift`), the window (`TraderApp`, `components/`), and the main-window hook/card (`useTrader88Mode`, `Trader88SettingsCard`).
- `src-tauri/src/commands/trader88_cmds.rs` — `trader88_analyze` (analysis-only model call; **does not** execute guidance tags) and `open_trader88_window`.
- `src-tauri/src/lib.rs` — the push-to-talk hotkey now also emits `voice-transcript` with `type: "ptt_transcript"`. The main window only reacts to `auto_transcript`, so its behavior is unchanged.
- `trader88.html`, `vite.config.ts` entry, `capabilities/default.json` (`trader-88` window), CSP (`api.exchange.coinbase.com`, `ws-feed.exchange.coinbase.com`, `media-src blob:` for TTS playback).
- Tests: `src/trader88/core.test.ts`, `pressure.test.ts` (recorded buyer-heavy, seller-heavy, balanced, buying-into-stall, low-activity and stale cases in `__fixtures__/`), `useTrader88Mode.test.ts`, `e2e/trader88.spec.ts`.

## Known limitations
- One exchange (Coinbase Exchange spot). Charts on other venues (Binance, CME, perpetuals) correctly show **mismatch** and get screen-only explanations.
- Feed evidence covers only trades received since the ADA Trader window opened. Older candles show "older than the feed's capture".
- The recorded test cases are synthetic recordings in Coinbase's exact wire format. They were not captured from the live exchange.
- Reading the chart from a screenshot depends on the vision model. Candle highlights are snapped to real candles on the ADA Trader chart, so they mark the same moment in time, not a pixel on your app.
- ADA Trader window strings are English-only. The settings card is translated (EN/ES/FR/JA).
- Desktop captions reuse the overlay caption, placed bottom-center of the primary screen.
