/**
 * Speaks analysis segments one at a time, firing a callback as each begins
 * so the chart highlight is synchronized with the voice.
 *
 * Speech engine order: ClickyX's configured TTS (speak_text) → the webview's
 * speechSynthesis → silent timed captions (always works, e.g. no TTS key).
 */
import type { Segment } from "./types";

export type Speaker = (text: string, signal: AbortSignal) => Promise<void>;

export interface SpeakOptions {
  speaker: Speaker;
  onSegmentStart(seg: Segment, index: number): void;
  onDone?(cancelled: boolean): void;
}

export interface SpeechHandle {
  cancel(): void;
  done: Promise<void>;
}

export function speakSegments(segments: readonly Segment[], opts: SpeakOptions): SpeechHandle {
  const ctrl = new AbortController();
  const done = (async () => {
    for (let i = 0; i < segments.length; i++) {
      if (ctrl.signal.aborted) break;
      opts.onSegmentStart(segments[i], i);
      try {
        await opts.speaker(segments[i].text, ctrl.signal);
      } catch {
        if (ctrl.signal.aborted) break;
      }
    }
    opts.onDone?.(ctrl.signal.aborted);
  })();
  return { cancel: () => ctrl.abort(), done };
}

/** Rough spoken duration: ~2.6 words/second, min 1.2 s. */
export function estimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1200, Math.round((words / 2.6) * 1000));
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

/** Silent speaker: just waits the estimated duration (captions only). */
export const captionSpeaker: Speaker = (text, signal) => sleep(estimateSpeechMs(text), signal);

/** Play returned TTS bytes; if none (system TTS already spoke), wait the estimate. */
export function makeTtsSpeaker(
  speakText: (text: string) => Promise<number[] | Uint8Array>,
  fallback: Speaker = webSpeechOrCaption,
): Speaker {
  let ttsBroken = false;
  return async (text, signal) => {
    if (ttsBroken) return fallback(text, signal);
    const started = Date.now();
    let bytes: number[] | Uint8Array;
    try {
      bytes = await speakText(text);
    } catch {
      ttsBroken = true; // e.g. no TTS key configured — stop retrying this session
      return fallback(text, signal);
    }
    if (signal.aborted) return;
    if (!bytes || bytes.length === 0) {
      const remaining = estimateSpeechMs(text) - (Date.now() - started);
      if (remaining > 0) await sleep(remaining, signal);
      return;
    }
    await playBytes(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), signal);
  };
}

function sniffMime(b: Uint8Array): string {
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return "audio/wav";
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67) return "audio/ogg";
  return "audio/mpeg";
}

function playBytes(bytes: Uint8Array, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: sniffMime(bytes) }));
    const audio = new Audio(url);
    const finish = () => {
      audio.pause();
      URL.revokeObjectURL(url);
      resolve();
    };
    audio.onended = finish;
    audio.onerror = finish;
    signal.addEventListener("abort", finish, { once: true });
    audio.play().catch(finish);
  });
}

export const webSpeechOrCaption: Speaker = (text, signal) => {
  const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") return captionSpeaker(text, signal);
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    const timeout = setTimeout(resolve, estimateSpeechMs(text) * 2.5);
    const end = () => {
      clearTimeout(timeout);
      resolve();
    };
    u.onend = end;
    u.onerror = end;
    signal.addEventListener(
      "abort",
      () => {
        synth.cancel();
        end();
      },
      { once: true },
    );
    synth.speak(u);
  });
};
