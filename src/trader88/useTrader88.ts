/**
 * useTrader88 — the ADA Trader engine for the ADA Trader window.
 *
 * Owns: settings, chart candles (react-query), the live trade feed + tape,
 * the 1 Hz pressure reading, chart↔feed match, screen tracking, and the
 * voice question → analysis → synchronized speech/highlight flow.
 *
 * Analysis only — nothing here can place orders or click on the desktop.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { commands, isTauri, listen } from "../bindings";
import { CoinbaseTradeFeed, COINBASE_EXCHANGE_ID, type SocketLike } from "./coinbase";
import { baseInterval, candleQuery, groupCandles } from "./timeframes";
import { DemoSocket } from "./demoFeed";
import { computeLevels } from "./levels";
import { feedUsableForChart, matchInstrument } from "./instrument";
import { computePressure, detectShift, fmtPrice, type PressureReading } from "./pressure";
import { buildAnalysisPrompt } from "./prompt";
import { parseAnalysis } from "./response";
import { ScreenTracker } from "./screenTracker";
import { loadTrader88Settings, saveTrader88Settings, TRADER88_STORAGE_KEY, type Trader88Settings } from "./settings";
import { explainPressure } from "./shift";
import { makeTtsSpeaker, speakSegments, type SpeechHandle } from "./speech";
import { TradeTape, mergeTradesIntoCandles, niceStep, volumeAtPrice } from "./tape";
import { collectEvidence, type Evidence } from "./evidence";
import type { FeedStatus, Highlight, Instrument, ScreenInstrument, Segment } from "./types";

export type AskState = "idle" | "listening" | "transcribing" | "capturing" | "thinking" | "speaking" | "error";

export interface Turn {
  id: number;
  question: string;
  segments: Segment[];
  screenSource: "tracked" | "screens" | "none";
  fallback: boolean;
  error?: string;
  /** Market and timeframe for drawings produced from ADA Trader's own chart. */
  drawingChart?: string;
  /** Built locally from trade data (no AI, no screenshot). */
  local?: boolean;
  candleAnswer?: boolean;
  at: number;
}

/** True in the browser preview / Playwright (no Tauri): use demo market data. */
export const DEMO_MODE = !isTauri || (typeof location !== "undefined" && /[?&]demo=1/.test(location.search));

/** "1-minute", "4-hour", "1-day" — plain names for candle sizes. */
function frameName(intervalMs: number): string {
  const min = Math.round(intervalMs / 60_000);
  if (min >= 1440 && min % 1440 === 0) return `${min / 1440}-day`;
  if (min >= 60 && min % 60 === 0) return `${min / 60}-hour`;
  return `${min}-minute`;
}

export function useTrader88() {
  const [settings, setSettingsState] = useState<Trader88Settings>(() => loadTrader88Settings());
  const intervalMs = settings.granularity * 1000;
  const chartKey = `${settings.productId}:${intervalMs}`;
  const instrument: Instrument = useMemo(
    () => ({ exchange: COINBASE_EXCHANGE_ID, symbol: settings.productId }),
    [settings.productId],
  );

  const updateSettings = useCallback((patch: Partial<Trader88Settings>) => {
    setSettingsState(saveTrader88Settings({ ...loadTrader88Settings(), ...patch }));
    window.dispatchEvent(new Event("clickyx:trader88-settings"));
  }, []);

  // Keep in sync with the main window's settings card.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRADER88_STORAGE_KEY) setSettingsState(loadTrader88Settings());
    };
    window.addEventListener("storage", onStorage);
    const reload = () => setSettingsState(loadTrader88Settings());
    window.addEventListener("clickyx:trader88-settings", reload);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("clickyx:trader88-settings", reload);
    };
  }, []);

  // ── Chart candles (public REST; demo data in the browser preview) ─────────
  const sourceInterval = baseInterval(settings.granularity);
  const candlesQuery = useQuery(candleQuery(settings.productId, sourceInterval, DEMO_MODE));

  // ── Live trade feed ───────────────────────────────────────────────────────
  const tapeRef = useRef(new TradeTape());
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("off");
  const [feedDetail, setFeedDetail] = useState<string>("");
  const lastMessageAtRef = useRef<number | null>(null);
  const feedSinceRef = useRef<number | null>(null);
  const [tapeVersion, setTapeVersion] = useState(0);

  useEffect(() => {
    tapeRef.current = new TradeTape();
    lastMessageAtRef.current = null;
    feedSinceRef.current = null;
    setTapeVersion((v) => v + 1);
    if (!settings.feedEnabled) {
      setFeedStatus("off");
      setFeedDetail("Live trades are turned off.");
      return;
    }
    const feed = new CoinbaseTradeFeed(
      {
        productId: settings.productId,
        socketFactory: DEMO_MODE ? () => new DemoSocket() as SocketLike : undefined,
      },
      {
        onTrade: (t) => {
          if (tapeRef.current.add(t) && feedSinceRef.current == null) feedSinceRef.current = t.time;
        },
        onActivity: (at) => {
          lastMessageAtRef.current = at;
        },
        onState: (s, detail) => {
          setFeedStatus(s);
          setFeedDetail(detail ?? "");
        },
      },
    );
    feed.start();
    return () => feed.stop();
  }, [settings.productId, settings.feedEnabled]);

  // ── Screen tracking (reuses ClickyX auto-capture) ─────────────────────────
  const trackerRef = useRef<ScreenTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new ScreenTracker({
      captureFocusedWindow: () => commands.captureFocusedWindow(),
      captureScreens: () => commands.captureScreens(),
      selfFocused: () => document.hasFocus(),
    });
  }
  const [trackedAt, setTrackedAt] = useState<number | null>(null);
  useEffect(() => {
    if (DEMO_MODE) return;
    let startedEngine = false;
    let cancelled = false;
    const tracker = trackerRef.current!;
    const poke = () =>
      void tracker.poke().then(() => {
        const f = tracker.latest();
        if (f && !cancelled) setTrackedAt(f.at);
      });
    commands
      .getAutoCaptureStatus()
      .then((st) => {
        if (!st?.running && !cancelled) {
          startedEngine = true;
          return commands.startAutoCapture(undefined, 2000);
        }
      })
      .catch(() => {
        /* engine unavailable — interval fallback below still tracks */
      });
    const unlisten = listen("auto-capture-frame", poke);
    const iv = setInterval(poke, 5000);
    return () => {
      cancelled = true;
      clearInterval(iv);
      void unlisten.then((u) => u());
      if (startedEngine) void commands.stopAutoCapture().catch(() => {});
    };
  }, []);

  // ── 1 Hz tick: pressure, staleness, merged candles ────────────────────────
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  const [screenInstrument, setScreenInstrument] = useState<ScreenInstrument | null>(null);
  const match = useMemo(() => matchInstrument(instrument, screenInstrument), [instrument, screenInstrument]);

  const effectiveFeedStatus: FeedStatus = useMemo(() => {
    if (feedStatus !== "live") return feedStatus;
    const last = lastMessageAtRef.current;
    return last == null || now - last > 10_000 ? "stale" : "live";
  }, [feedStatus, now]);

  const pressure: PressureReading = useMemo(
    () =>
      computePressure({
        trades: tapeRef.current.all(),
        now,
        feedStatus: effectiveFeedStatus,
        lastMessageAt: lastMessageAtRef.current,
        match,
      }),
    // tapeVersion: a new tape after an instrument switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [now, effectiveFeedStatus, match, tapeVersion],
  );

  const candles = useMemo(() => {
    const base = groupCandles(candlesQuery.data ?? [], intervalMs / 1000);
    if (!base.length) return base;
    const from = base[0].time;
    return mergeTradesIntoCandles(base, tapeRef.current.between(from, Infinity), intervalMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candlesQuery.data, now, intervalMs, tapeVersion]);

  const vap = useMemo(() => {
    const vis = candles.slice(-120);
    if (!vis.length) return [];
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of vis) {
      lo = Math.min(lo, c.low);
      hi = Math.max(hi, c.high);
    }
    return volumeAtPrice(tapeRef.current.between(vis[0].time, Infinity), niceStep(lo, hi, 48));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles]);

  const levels = useMemo(() => computeLevels(candles.slice(-120), vap), [candles, vap]);

  const feedUsable = effectiveFeedStatus === "live" && feedUsableForChart(match);

  // ── Highlights, evidence and speech ───────────────────────────────────────
  const [turns, setTurns] = useState<Turn[]>([]);
  const [askState, setAskState] = useState<AskState>("idle");
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<Highlight | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const selectedTime = useRef<number | null>(null);
  useEffect(() => {
    selectedTime.current = null;
    setEvidence(null);
    setActiveHighlight(null);
  }, [settings.productId, intervalMs]);
  const speechRef = useRef<SpeechHandle | null>(null);
  const turnId = useRef(0);
  const speaker = useMemo(() => makeTtsSpeaker((t) => commands.speakText(t)), []);

  const inspect = useCallback(
    (h: Highlight) => {
      selectedTime.current = h.kind === "candle" ? h.time : null;
      setActiveHighlight(h);
      setEvidence(
        collectEvidence(h, {
          tape: tapeRef.current,
          candles,
          intervalMs,
          feedUsable,
          feedSince: feedSinceRef.current,
        }),
      );
    },
    [candles, intervalMs, feedUsable],
  );

  const stopSpeaking = useCallback(() => {
    speechRef.current?.cancel();
    speechRef.current = null;
  }, []);

  const caption = useCallback(
    (text: string) => {
      if (!settings.desktopCaptions || DEMO_MODE) return;
      const x = Math.round((window.screen?.availWidth ?? 1280) / 2);
      const y = Math.round((window.screen?.availHeight ?? 800) - 140);
      void commands.overlayShowCaption(text, x, y).catch(() => {});
    },
    [settings.desktopCaptions],
  );

  const playSegments = useCallback(
    (segments: Segment[]) => {
      stopSpeaking();
      setAskState("speaking");
      const handle = speakSegments(segments, {
        speaker,
        onSegmentStart: (seg) => {
          setActiveSegmentId(seg.id);
          if (seg.highlight) setActiveHighlight(seg.highlight);
          caption(seg.text);
        },
        onDone: (cancelled) => {
          if (speechRef.current === handle) {
            speechRef.current = null;
            if (!cancelled) setAskState("idle");
          }
        },
      });
      speechRef.current = handle;
    },
    [speaker, stopSpeaking, caption],
  );

  // Keep the latest context available to async callbacks.
  const ctxRef = useRef({ candles, levels, vap, pressure, match, feedUsable, instrument, settings, feedStatus: effectiveFeedStatus, intervalMs });
  ctxRef.current = { candles, levels, vap, pressure, match, feedUsable, instrument, settings, feedStatus: effectiveFeedStatus, intervalMs };

  const ask = useCallback(
    async (question: string, chartOnly = false) => {
      const q = question.trim();
      if (!q) return;
      stopSpeaking();
      const id = ++turnId.current;
      const data = ctxRef.current;
      const external = /\b(screen|broker|window|desktop|account|ibkr|trader workstation)\b/i.test(q);
      const selected = /\b(highlighted|selected|clicked|marked|this candle|that candle)\b/i.test(q);
      const candle = /\b(candle|bar|candlestick)\b/i.test(q);
      if (!external && !chartOnly && (selected || candle || /\b(buyers?|sellers?|pressure)\b/i.test(q))) {
        const segments: Segment[] = [];
        const time = selected || (candle && !/\b(latest|current|last)\b/i.test(q) && selectedTime.current !== null)
          ? selectedTime.current : data.candles[data.candles.length - 1]?.time;
        const bar = data.candles.find(b => b.time === time);
        const candleAnswer = selected || candle;
        if (!candleAnswer) {
          segments.push(...explainPressure(data.pressure, data.instrument.symbol, data.candles, data.intervalMs, false));
        } else if (!bar) {
          segments.push({ id:"select", source:"interpretation", section:"context",
            text: selected ? "Click a candle on this chart, then ask again." : "Waiting for chart candles. Check the market connection and try again." });
        } else {
          const highlight: Highlight = {kind:"candle",time:bar.time};
          const detail = collectEvidence(highlight,{tape:tapeRef.current,candles:data.candles,
            intervalMs:data.intervalMs,feedUsable:data.feedUsable,feedSince:feedSinceRef.current});
          const change = bar.close - bar.open;
          const pct = bar.open ? Math.abs((change / bar.open) * 100) : 0;
          const move = pct < 0.005 ? "was flat" : change > 0 ? "rose " + pct.toFixed(2) + "%" : "fell " + pct.toFixed(2) + "%";
          const frame = frameName(data.intervalMs);
          const live = bar.time + data.intervalMs > Date.now();
          const stamp = data.intervalMs >= 86_400_000
            ? new Date(bar.time).toLocaleDateString([], {month:"short",day:"numeric"})
            : new Date(bar.time).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
          segments.push({id:"candle",source:"feed",section:"context",highlight,
            text: "The " + frame + " candle for " + data.instrument.symbol + (data.intervalMs >= 86_400_000 ? " on " : " at ") + stamp + " " + move +
              ". Open $" + fmtPrice(bar.open) + ", high $" + fmtPrice(bar.high) + ", low $" + fmtPrice(bar.low) +
              (live ? ", latest $" : ", close $") + fmtPrice(bar.close) + ". Volume " + bar.volume.toLocaleString(undefined,{maximumSignificantDigits:6}) +
              (live ? ". This candle is still forming." : ".")});
          segments.push({id:"trades",section:"observations",source:"feed",
            text: !data.feedUsable ? "Trade breakdown unavailable for this chart." : detail.note || ("Recorded " + detail.trades.length + " trades. Buyer-initiated volume " +
              detail.buyVolume.toPrecision(4) + ", seller-initiated volume " + detail.sellVolume.toPrecision(4) + ".")});
        }
        setTurns(t => [{id, question:q, segments, screenSource:"none", local:true, candleAnswer, fallback:false, at:Date.now()}, ...t].slice(0,20) as Turn[]);
        playSegments(segments);
        return;
      }
      chartOnly ||= !external && /\b(chart|trend|support|resistance|levels?|candles|momentum|price|market|right now|happening|going on)\b/i.test(q);
      if (!chartOnly) setAskState("capturing");
      const shot = chartOnly
        ? { images: [], source: "none" as const }
        : await trackerRef.current!.imagesForQuestion();
      if (id !== turnId.current) return;
      const c = ctxRef.current;
      const drawingChart = chartOnly ? `${c.instrument.symbol}:${c.intervalMs}` : undefined;
      setAskState("thinking");
      const statusText =
        c.feedStatus === "live"
          ? `live Coinbase ${c.instrument.symbol} trades`
          : c.feedStatus === "stale"
            ? "feed is stale (no recent messages)"
            : c.feedStatus === "unsupported"
              ? "no feed adapter for this exchange"
              : `feed ${c.feedStatus}`;
      const prompt = buildAnalysisPrompt({
        question: q,
        instrument: c.instrument,
        intervalSec: c.intervalMs / 1000,
        candles: c.candles,
        levels: c.levels,
        hasScreenshot: shot.images.length > 0,
        chartOnly,
        feed: { usable: !chartOnly && c.feedUsable, statusText, match: c.match, pressure: c.pressure, vap: c.vap },
      });
      try {
        const raw = await commands.trader88Analyze(prompt, shot.images, null);
        if (id !== turnId.current) return; // superseded by a newer question
        if (drawingChart && (ctxRef.current.instrument.symbol !== c.instrument.symbol || ctxRef.current.intervalMs !== c.intervalMs)) {
          setAskState("idle");
          return;
        }
        let analysis = parseAnalysis(raw ?? "", { candles: c.candles, intervalMs: c.intervalMs, feedUsable: !chartOnly && c.feedUsable, screenshotAttached: shot.images.length > 0 });
        if (!chartOnly && analysis.screenInstrument) {
          setScreenInstrument(analysis.screenInstrument);
          const m = matchInstrument(c.instrument, analysis.screenInstrument);
          if (m.state === "mismatch" && c.feedUsable) {
            // The screen shows a different instrument/exchange: re-label any feed claims.
            analysis = parseAnalysis(raw ?? "", { candles: c.candles, intervalMs: c.intervalMs, feedUsable: false, screenshotAttached: shot.images.length > 0 });
          }
        }
        setTurns((t) => [
          { id, question: q, segments: analysis.segments, screenSource: shot.source, fallback: analysis.fallback, at: Date.now(), drawingChart },
          ...t,
        ].slice(0, 20));
        playSegments(analysis.segments);
      } catch (e) {
        if (id !== turnId.current) return;
        const msg = String(e instanceof Error ? e.message : e);
        if (drawingChart && (ctxRef.current.instrument.symbol !== c.instrument.symbol || ctxRef.current.intervalMs !== c.intervalMs)) {
          setAskState("idle");
          return;
        }
        if (drawingChart && c.candles.length) {
          const bars = c.candles.slice(-120);
          const start = bars[0].open;
          const end = bars[bars.length - 1].close;
          const segments: Segment[] = [{
            id: "chart-move", section: "context", source: "interpretation",
            text: `Across the last ${bars.length} candles, ${c.instrument.symbol} moved from $${fmtPrice(start)} to $${fmtPrice(end)} (${((end / start - 1) * 100).toFixed(2)}%).`,
          }];
          for (const level of c.levels.filter(l => l.kind === "range_low" || l.kind === "range_high")) {
            const label = level.kind === "range_low" ? "Range low" : "Range high";
            segments.push({
              id: level.kind, section: "levels", source: "interpretation",
              text: `${label} at $${fmtPrice(level.price)} is a possible ${level.kind === "range_low" ? "support" : "resistance"} level.`,
              highlight: { kind: "level", price: level.price, label },
            });
          }
          setTurns(t => [{ id, question: q, segments, screenSource: shot.source, drawingChart, local: true, fallback: false, at: Date.now() }, ...t].slice(0, 20));
          playSegments(segments);
          return;
        }
        setTurns((t) => [
          { id, question: q, segments: [], screenSource: "none", drawingChart, fallback: true, error: /api key|not configured/i.test(msg)
            ? "For AI questions, open ClickyX tools → Settings → AI Providers and configure a provider. You can ask about a selected candle, buyers vs. sellers, or the trend without a key." : msg, at: Date.now() },
          ...t,
        ]);
        setAskState("error");
      }
    },
    [playSegments, stopSpeaking],
  );

  // ── Voice: in-window hold-to-talk + ClickyX always-on / PTT transcripts ──
  const startListening = useCallback(async () => {
    stopSpeaking();
    try {
      await commands.startRecording();
      setAskState("listening");
      return true;
    } catch (e) {
      setAskState("error");
      setTurns((t) => [{ id: ++turnId.current, question: "Voice question", segments: [], screenSource: "none", fallback: true, error: `The microphone didn't start. Check that ClickyX can use your mic. (${String(e)})`, at: Date.now() }, ...t]);
      return false;
    }
  }, [stopSpeaking]);

  const stopListening = useCallback(async () => {
    setAskState("transcribing");
    try {
      const text = await commands.stopRecording();
      if (!text?.trim()) throw new Error("No speech recognized. Hold the button while speaking and try again.");
      await ask(text);
    } catch (error) {
      setAskState("error");
      setTurns(t => [{ id: ++turnId.current, question: "Voice question", segments: [], screenSource: "none", fallback: true, error: `Voice transcription failed: ${String(error)}`, at: Date.now() }, ...t].slice(0, 20) as Turn[]);
    }
  }, [ask]);

  const answerVoiceRef = useRef(settings.answerVoice);
  answerVoiceRef.current = settings.answerVoice;
  useEffect(() => {
    const un = listen<{ type: string; text: string }>("voice-transcript", (e) => {
      const p = e.payload;
      if (!answerVoiceRef.current || !p?.text) return;
      if (p.type === "auto_transcript" || p.type === "ptt_transcript") void ask(p.text);
    });
    return () => void un.then((u) => u());
  }, [ask]);

  // ── Pressure shifts ───────────────────────────────────────────────────────
  const prevPressure = useRef<PressureReading | null>(null);
  const [lastShiftAt, setLastShiftAt] = useState<number | null>(null);
  useEffect(() => {
    const prev = prevPressure.current;
    prevPressure.current = pressure;
    if (detectShift(prev, pressure)) {
      setLastShiftAt(pressure.windowEnd);
      if (settings.announceShifts && askState === "idle") {
        playSegments(explainPressure(pressure, instrument.symbol, candles, intervalMs, true));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressure]);

  const explainMeter = useCallback(() => {
    selectedTime.current = null;
    const segs = explainPressure(pressure, instrument.symbol, candles, intervalMs, false);
    const zone = segs.find((s) => s.highlight)?.highlight;
    setEvidence({
      title: `Buyers vs. sellers · last ${Math.round((pressure.windowEnd - pressure.windowStart) / 1000)} seconds`,
      from: pressure.windowStart,
      to: pressure.windowEnd,
      priceLow: pressure.priceLow ?? 0,
      priceHigh: pressure.priceHigh ?? 0,
      trades: pressure.trades,
      buyVolume: pressure.buyVolume,
      sellVolume: pressure.sellVolume,
      byPrice: pressure.trades.length
        ? volumeAtPrice(pressure.trades, niceStep(pressure.priceLow ?? 0, pressure.priceHigh ?? 1, 12))
        : [],
      note: pressure.status === "ok" ? null : pressure.statusDetail,
    });
    if (zone) setActiveHighlight(zone);
    setTurns((t) => [{ id: ++turnId.current, question: "What is the buyers vs. sellers meter showing?", segments: segs, screenSource: "none", fallback: false, local: true, at: Date.now() }, ...t]);
    playSegments(segs);
  }, [pressure, instrument.symbol, candles, intervalMs, playSegments]);

  return {
    settings,
    updateSettings,
    instrument,
    intervalMs,
    candles,
    candlesError: candlesQuery.error ? String((candlesQuery.error as Error).message ?? candlesQuery.error) : null,
    candlesLoading: candlesQuery.isLoading,
    levels,
    vap,
    feedStatus: effectiveFeedStatus,
    feedDetail,
    feedUsable,
    feedSince: feedSinceRef.current,
    tapeSize: tapeRef.current.size,
    latestTrade: tapeRef.current.all().at(-1),
    match,
    screenInstrument,
    pressure,
    lastShiftAt,
    trackedAt,
    turns,
    askState,
    activeSegmentId,
    activeHighlight,
    chartKey,
    setActiveHighlight,
    evidence,
    closeEvidence: () => setEvidence(null),
    inspect,
    ask,
    startListening,
    stopListening,
    stopSpeaking: () => {
      stopSpeaking();
      setAskState("idle");
    },
    explainMeter,
    replaySegments: playSegments,
    now,
  };
}

export type Trader88Engine = ReturnType<typeof useTrader88>;
