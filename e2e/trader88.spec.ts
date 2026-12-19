import { test, expect, type Page } from "@playwright/test";

/**
 * ADA Trader (browser preview). Tauri isn't available here, so market data
 * comes from the demo feed (real Coinbase wire format through the real
 * parser) and the AI reply comes from the bindings.ts mock, which builds a
 * valid analysis from the prompt's own candle data.
 */

async function regime(page: Page, r: string) {
  await page.evaluate((r) => window.dispatchEvent(new CustomEvent("t88-demo", { detail: { regime: r } })), r);
}

async function chartPoint(page: Page, pos: { x: number; y: number }) {
  const box = await page.getByTestId("t88-chart").locator("canvas").boundingBox();
  if (!box) throw new Error("chart not visible");
  return { x: box.x + pos.x, y: box.y + pos.y };
}

test.describe("ADA Trader window", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/trader88.html");
    await expect(page.getByTestId("t88-feed-status")).toContainText("Simulated trades: On", { timeout: 20_000 });
  });

  test("a first chart lesson works after the preview server disconnects", async ({ page, context }) => {
    await context.setOffline(true);
    try {
      const input = page.getByTestId("t88-input");
      await input.fill("Can you show me how to read the chart?");
      await input.press("Enter");
      await expect(page.getByTestId("t88-segment").filter({ hasText: "wicks" })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test("voice question → synchronized explanation, chart highlight and clickable evidence", async ({ page }) => {
    await page.waitForTimeout(3000); // let the feed collect some trades
    // Chart-only questions answer from ADA Trader's own chart (no screenshot).
    await page.getByTestId("t88-input").fill("What's happening on this chart?");
    await page.getByTestId("t88-input").press("Enter");
    const chartTurn = page.locator(".t88-explain > .t88-turn").first();
    await expect(chartTurn.getByTestId("t88-segment").first()).toBeVisible({ timeout: 20_000 });
    const chartSources = await chartTurn.getByTestId("t88-segment").evaluateAll((els) => els.map((e) => e.getAttribute("data-source")));
    expect(chartSources).not.toContain("screen");
    await page.locator(".t88-mic-speaking, .t88-mic-idle").first().waitFor();
    if (await page.locator(".t88-mic-speaking").count()) await page.getByTestId("t88-mic").dispatchEvent("pointerdown", { isPrimary: true, button: 0 });

    // Questions about the screen look at the user's trading app.
    await page.getByTestId("t88-input").fill("What's happening on my screen?");
    await page.getByTestId("t88-input").press("Enter");
    await expect(page.locator(".t88-explain > .t88-turn").first().locator(".t88-q")).toContainText("my screen", { timeout: 20_000 });

    const segs = page.locator(".t88-explain > .t88-turn").first().getByTestId("t88-segment");
    await expect(segs.first()).toBeVisible({ timeout: 20_000 });
    // Every source label is one of the three distinct kinds.
    const sources = await segs.evaluateAll((els) => els.map((e) => e.getAttribute("data-source")));
    expect(sources.every((s) => s === "screen" || s === "feed" || s === "interpretation")).toBe(true);
    expect(sources).toContain("screen");
    expect(sources).toContain("interpretation");

    // As each segment is spoken, the chart's active highlight follows it.
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      await expect(page.locator(".t88-seg-active")).toHaveCount(1, { timeout: 15_000 });
      const key = await page.getByTestId("t88-active-highlight").textContent();
      expect(key).toBeTruthy();
      seen.add(key!);
      await page.waitForFunction(
        (k) => document.querySelector('[data-testid="t88-active-highlight"]')?.textContent !== k,
        key,
        { timeout: 15_000 },
      );
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);

    // Plain-word labels and the "what the words mean" guide are on screen.
    await expect(page.locator(".t88-badge").first()).toHaveText(/Seen on your chart|Trade data|Best guess/);
    await page.getByTestId("t88-glossary").locator("summary").click();
    await expect(page.getByTestId("t88-glossary")).toContainText("Price floor (support)");

    // Clicking a highlighted segment opens its evidence.
    await page.locator(".t88-seg-hl").first().click();
    await expect(page.getByTestId("t88-evidence")).toBeVisible();
  });

  test("clicking the chart inspects supporting trades and replays the sequence", async ({ page }) => {
    await page.waitForTimeout(4000);
    const box = await page.getByTestId("t88-chart").locator("canvas").boundingBox();
    // The newest candle sits at the right edge of the plot (left of the price axis).
    const p = await chartPoint(page, { x: box!.width - 74 - 4, y: box!.height / 2 });
    await page.mouse.click(p.x, p.y);
    const ev = page.getByTestId("t88-evidence");
    await expect(ev).toBeVisible();
    await expect(ev).toContainText("Buyers pushed");
    await ev.getByTestId("t88-replay-btn").click();
    await expect(ev.getByTestId("t88-replay-progress")).toBeVisible();
    await expect(ev.getByTestId("t88-replay-btn")).toHaveText(/Play again/, { timeout: 30_000 });
  });

  test("pressure meter: buyer-heavy, seller-heavy, balanced, absorption, low-activity and stale", async ({ page }) => {
    const meter = page.getByTestId("t88-meter");
    test.setTimeout(150_000);

    await regime(page, "buyers");
    await expect(meter).toHaveAttribute("data-bias", "buyers", { timeout: 40_000 });

    await regime(page, "sellers");
    await expect(meter).toHaveAttribute("data-bias", "sellers", { timeout: 40_000 });

    await regime(page, "absorption");
    await expect(meter).toContainText("One possible reason: sellers were quietly selling", { timeout: 40_000 });
    await expect(meter).toContainText("Buyers");
    await expect(meter).toContainText("Price");

    await regime(page, "balanced");
    await expect(meter).toHaveAttribute("data-bias", "balanced", { timeout: 40_000 });

    // Inspecting the meter shows the breakdown and highlights the window on the chart.
    await meter.click();
    await expect(page.getByTestId("t88-evidence")).toContainText("Buyers vs. sellers");
    await expect(page.getByTestId("t88-active-highlight")).toHaveText(/^z:/);

    await regime(page, "quiet");
    await expect(meter).toHaveAttribute("data-status", "low_activity", { timeout: 45_000 });

    await regime(page, "stale");
    await expect(meter).toHaveAttribute("data-status", "stale", { timeout: 20_000 });
    await expect(page.getByTestId("t88-feed-status")).toContainText("Delayed");

    // Screen-based explanations still work with a stale feed — and never cite the feed.
    await page.getByTestId("t88-input").fill("What should I watch?");
    await page.getByTestId("t88-input").press("Enter");
    // Scope to the newest answer (earlier answers stay folded underneath).
    const latest = page.locator(".t88-explain > .t88-turn").first();
    await expect(latest.locator(".t88-q")).toContainText("What should I watch?", { timeout: 20_000 });
    await expect(latest.getByTestId("t88-segment").first()).toBeVisible();
    const sources = await latest.getByTestId("t88-segment").evaluateAll((els) => els.map((e) => e.getAttribute("data-source")));
    expect(sources).toContain("screen");
    expect(sources).not.toContain("feed");
  });
});

test.describe("ADA Trader mode in ClickyX", () => {
  test("off by default: no palette entry; enabling adds it; disabling removes it", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".tab-bar", { timeout: 10_000 });

    await page.keyboard.press("Control+k");
    await page.locator(".palette-box input").fill("ada trader");
    await expect(page.locator(".palette-box")).not.toContainText("Open ADA Trader");
    await page.keyboard.press("Escape");

    await page.click('[role="tab"]:has-text("Settings")');
    const card = page.getByTestId("trader88-settings");
    await card.scrollIntoViewIfNeeded();
    const toggle = card.getByRole("checkbox");
    await expect(toggle).not.toBeChecked();
    await expect(card.getByRole("button", { name: "Open ADA Trader", exact: true })).toHaveCount(0);

    await toggle.check();
    await expect(card.getByRole("button", { name: "Open ADA Trader", exact: true })).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.locator(".palette-box input").fill("ada trader");
    await expect(page.locator(".palette-box")).toContainText("Open ADA Trader");
    await page.keyboard.press("Escape");

    await toggle.uncheck();
    await page.keyboard.press("Control+k");
    await page.locator(".palette-box input").fill("ada trader");
    await expect(page.locator(".palette-box")).not.toContainText("Open ADA Trader");
  });
});
