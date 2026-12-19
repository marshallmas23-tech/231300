import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { commands } from "../bindings";
import { Chart, IndicatorLegend } from "./components/Chart";
import { demoCandles } from "./demoFeed";
import { parseIbkrSnapshot } from "./ibkr";
import { computeLevels } from "./levels";
import { DEMO_MODE } from "./useTrader88";

export function IbkrChart({ onBack }: { onBack(): void }) {
  const query = useQuery({
    queryKey: ["trader88-ibkr"],
    queryFn: async () => DEMO_MODE
      ? { symbol: "Demo stock", candles: demoCandles(60), status: "Practice mode — simulated bars", updatedAt: null, extendedHours: false }
      : parseIbkrSnapshot(await commands.trader88IbkrSnapshot()),
    refetchInterval: DEMO_MODE ? false : 2_500,
    refetchIntervalInBackground: true,
    retry: false,
  });
  const data = query.data;
  const lastCandle = data?.candles.at(-1);
  const levels = useMemo(() => computeLevels(data?.candles.slice(0, -1) ?? []), [data]);
  const quiet = data?.updatedAt != null && Date.now() - data.updatedAt > 30_000;
  const status = query.error?.message ?? (quiet ? "No recent IBKR updates" : data?.status) ?? "Connecting…";

  return (
    <div className="t88-app">
      <header className="t88-top">
        <div className="t88-brand"><span className="t88-logo">ADA</span> Trader · IBKR stocks</div>
        <button className="t88-source-button" onClick={onBack}>Coinbase chart</button>
      </header>
      <section className="t88-chart-col t88-stock-chart">
        <div className="t88-chart-foot" role="status">
          {data && <strong>{data.symbol} · 1-minute candles · {data.extendedHours ? "Includes extended hours" : "Regular hours"} · </strong>}
          {status}
          {lastCandle && <> · Latest candle: {new Date(lastCandle.time).toLocaleString()}</>}
        </div>
        {data?.candles.length ? (
          <Chart key={data.symbol} candles={data.candles} intervalMs={60_000} levels={levels}
            highlights={[]} active={null} />
        ) : (
          <p className="t88-empty">Start the local IBKR connector with the ticker you want to watch.</p>
        )}
        <div className="t88-chart-foot">
          <IndicatorLegend />
        </div>
      </section>
    </div>
  );
}
