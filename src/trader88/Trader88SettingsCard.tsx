/**
 * Settings card for the optional ADA Trader mode (bottom of Settings › General).
 * Off by default; while off, nothing else in ClickyX changes.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useTrader88Mode } from "./useTrader88Mode";

const PRODUCTS = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "DOGE-USD", "LTC-USD", "AVAX-USD", "LINK-USD"];

export default function Trader88SettingsCard() {
  const { t } = useTranslation();
  const { settings, update, openWindow } = useTrader88Mode();
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="settings-section elevated-card" data-testid="trader88-settings">
      <h3>{t("t88.title")}</h3>
      <div className="setting-row">
        <label htmlFor="t88-enabled">{t("t88.enable")}</label>
        <input
          id="t88-enabled"
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
          aria-label={t("t88.enable")}
        />
      </div>
      <p className="settings-hint">{t("t88.hint")}</p>
      {settings.enabled && (
        <>
          <div className="setting-row">
            <label htmlFor="t88-product">{t("t88.instrument")}</label>
            <select
              id="t88-product"
              className="setting-select"
              value={settings.productId}
              onChange={(e) => update({ productId: e.target.value })}
            >
              {[...new Set([settings.productId, ...PRODUCTS])].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="setting-row">
            <button
              className="btn btn-primary"
              onClick={() => {
                setError(null);
                openWindow().catch((e: unknown) => setError(String(e)));
              }}
            >
              {t("t88.open")}
            </button>
          </div>
          {error && <div className="settings-error">{error}</div>}
        </>
      )}
    </section>
  );
}
