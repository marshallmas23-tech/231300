/**
 * useTrader88Mode — main-window side of ADA Trader.
 *
 * Reads the (local-first) mode settings, keeps them in sync across windows,
 * and — only while the mode is ON — registers the "Open ADA Trader" command
 * palette entry. With the mode off this hook changes nothing in ClickyX.
 */
import { useCallback, useEffect, useState } from "react";
import { commands } from "../bindings";
import { registerPaletteItems } from "../components/paletteRegistry";
import {
  loadTrader88Settings,
  saveTrader88Settings,
  TRADER88_STORAGE_KEY,
  type Trader88Settings,
} from "./settings";

export const TRADER88_CHANGED_EVENT = "clickyx:trader88-settings";

export function useTrader88Mode(paletteLabels?: { label: string; description: string }) {
  const [settings, setSettings] = useState<Trader88Settings>(() => loadTrader88Settings());

  useEffect(() => {
    const reload = () => setSettings(loadTrader88Settings());
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRADER88_STORAGE_KEY) reload();
    };
    window.addEventListener("storage", onStorage); // other windows
    window.addEventListener(TRADER88_CHANGED_EVENT, reload); // this window
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(TRADER88_CHANGED_EVENT, reload);
    };
  }, []);

  const update = useCallback((patch: Partial<Trader88Settings>) => {
    const next = saveTrader88Settings({ ...loadTrader88Settings(), ...patch });
    setSettings(next);
    window.dispatchEvent(new Event(TRADER88_CHANGED_EVENT));
    return next;
  }, []);

  const openWindow = useCallback(() => commands.openTrader88Window(), []);

  const label = paletteLabels?.label;
  const description = paletteLabels?.description;
  useEffect(() => {
    if (!settings.enabled || !label) return;
    return registerPaletteItems([
      {
        id: "trader88-open",
        label,
        description: description ?? "",
        icon: "sparkle",
        keywords: ["ada", "trader", "chart", "market", "trading", "buyers", "sellers"],
        action: () => void commands.openTrader88Window(),
        category: "ADA Trader",
      },
    ]);
  }, [settings.enabled, label, description]);

  return { settings, update, openWindow };
}
