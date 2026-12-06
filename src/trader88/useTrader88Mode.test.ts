import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { useTrader88Mode } from "./useTrader88Mode";
import { clearPaletteRegistry, getPaletteItems } from "../components/paletteRegistry";
import { TRADER88_STORAGE_KEY } from "./settings";

const labels = { label: "Open ADA Trader", description: "Open the ADA Trader analysis window" };

beforeEach(() => {
  localStorage.clear();
  clearPaletteRegistry();
});

afterEach(() => {
  clearPaletteRegistry();
});

describe("useTrader88Mode", () => {
  it("is off by default and registers nothing in the command palette", () => {
    const { result } = renderHook(() => useTrader88Mode(labels));
    expect(result.current.settings.enabled).toBe(false);
    expect(getPaletteItems().some((i) => i.id === "trader88-open")).toBe(false);
  });

  it("enabling persists, registers the palette entry; disabling removes it", () => {
    const { result } = renderHook(() => useTrader88Mode(labels));
    act(() => {
      result.current.update({ enabled: true });
    });
    expect(result.current.settings.enabled).toBe(true);
    expect(JSON.parse(localStorage.getItem(TRADER88_STORAGE_KEY)!).enabled).toBe(true);
    expect(getPaletteItems().find((i) => i.id === "trader88-open")?.label).toBe("Open ADA Trader");

    act(() => {
      result.current.update({ enabled: false });
    });
    expect(getPaletteItems().some((i) => i.id === "trader88-open")).toBe(false);
  });

  it("opens the ADA Trader window through the typed binding", async () => {
    const { result } = renderHook(() => useTrader88Mode(labels));
    await act(async () => {
      await result.current.openWindow();
    });
    expect(invoke).toHaveBeenCalledWith("open_trader88_window");
  });

  it("picks up changes made in another window", () => {
    const { result } = renderHook(() => useTrader88Mode(labels));
    act(() => {
      localStorage.setItem(TRADER88_STORAGE_KEY, JSON.stringify({ enabled: true, productId: "ETH-USD" }));
      window.dispatchEvent(new StorageEvent("storage", { key: TRADER88_STORAGE_KEY }));
    });
    expect(result.current.settings.enabled).toBe(true);
    expect(result.current.settings.productId).toBe("ETH-USD");
  });
});
