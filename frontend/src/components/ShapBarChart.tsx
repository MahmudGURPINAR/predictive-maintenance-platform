import { BrainCircuit, ShieldCheck, TrendingUp } from "lucide-react";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RoutedEngine, ShapContributor } from "../types/api";

interface ShapBarChartProps {
  contributors: ShapContributor[];
  routedEngine: RoutedEngine;
  title?: string;
  compact?: boolean;
}

interface ShapChartRow extends ShapContributor {
  shortLabel: string;
  signedImpact: number;
}

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ShapChartRow }>;
}

function ShapTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const item = payload[0].payload;
  const isRiskIncrease = item.direction === "risk_increase";

  return (
    <div className="max-w-xs rounded-lg border border-slate-700 bg-[#0B1120]/95 p-3 text-xs shadow-xl backdrop-blur">
      <p className="font-semibold text-slate-100">{item.label}</p>
      <p className="telemetry-num mt-0.5 text-[11px] text-slate-400">
        Özellik: {item.feature}
      </p>

      <div className="mt-2 space-y-1 border-t border-slate-800 pt-2">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Risk Yönü:</span>
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              isRiskIncrease ? "text-red-400" : "text-emerald-400"
            }`}
          >
            {isRiskIncrease ? (
              <>
                <TrendingUp className="h-3 w-3" />
                Riski Artırıyor
              </>
            ) : (
              <>
                <ShieldCheck className="h-3 w-3" />
                Riski Azaltıyor
              </>
            )}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Ham SHAP Değeri:</span>
          <span className="telemetry-num font-bold text-slate-100">
            {item.shap_value >= 0 ? "+" : ""}
            {item.shap_value.toFixed(4)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Sensör Ölçümü:</span>
          <span className="telemetry-num font-semibold text-sky-300">
            {item.feature_value !== null ? item.feature_value.toFixed(3) : "—"}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ShapBarChart({
  contributors,
  routedEngine,
  title = "Anlık XAI Kök Neden Analizi (SHAP — İlk 5 Sensör)",
  compact = false,
}: ShapBarChartProps) {
  const { chartData, xDomain } = useMemo(() => {
    const maxChars = compact ? 24 : 32;
    const rows: ShapChartRow[] = contributors.slice(0, 5).map((item) => {
      const magnitude = Math.abs(item.shap_value);
      return {
        ...item,
        shortLabel: truncateLabel(item.label, maxChars),
        signedImpact:
          item.direction === "risk_increase" ? magnitude : -magnitude,
      };
    });

    const maxAbs = rows.reduce(
      (acc, r) => Math.max(acc, Math.abs(r.signedImpact)),
      0
    );
    const bound = maxAbs > 0 ? Number((maxAbs * 1.18).toFixed(4)) : 0.1;
    return {
      chartData: rows,
      xDomain: [-bound, bound] as [number, number],
    };
  }, [contributors, compact]);

  const explainerTag =
    routedEngine === "nasa_rul"
      ? "TreeExplainer (XGBoost RUL)"
      : "TreeExplainer (XGBoost Arıza)";

  return (
    <section className="scada-panel flex flex-col justify-between p-4 sm:p-5">
      {/* Başlık & Motor Etiketi */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-400">
            <BrainCircuit className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
            <p className="text-[11px] text-slate-400">
              Sağa (+) kırmızı çubuklar riski artırır; sola (−) yeşil çubuklar
              riski azaltır
            </p>
          </div>
        </div>

        <span className="telemetry-num rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-semibold text-sky-300">
          {explainerTag}
        </span>
      </div>

      {/* Grafik Gövdesi */}
      {chartData.length === 0 ? (
        <div
          className={`mt-4 flex ${
            compact ? "h-52" : "h-64"
          } flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 bg-[#0B1120]/50 px-4 text-center`}
        >
          <BrainCircuit className="h-7 w-7 text-slate-600" />
          <p className="mt-2 text-xs font-medium text-slate-400">
            SHAP açıklaması için canlı telemetri bekleniyor.
          </p>
        </div>
      ) : (
        <div
          className={`mt-4 w-full min-w-0 ${compact ? "h-60" : "h-72"}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="vertical"
              margin={{ top: 6, right: 18, left: 6, bottom: 6 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#1E293B"
                horizontal={false}
              />
              <XAxis
                type="number"
                domain={xDomain}
                tick={{ fill: "#94A3B8", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                tickFormatter={(val: number) =>
                  Math.abs(val) < 0.0005 ? "0" : val.toFixed(2)
                }
              />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={compact ? 148 : 196}
                tick={{ fill: "#E2E8F0", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={false}
              />
              <ReferenceLine x={0} stroke="#64748B" strokeWidth={1.5} />
              <Tooltip
                cursor={{ fill: "rgba(148, 163, 184, 0.08)" }}
                content={<ShapTooltip />}
              />
              <Bar
                dataKey="signedImpact"
                isAnimationActive={false}
                barSize={compact ? 18 : 22}
                radius={[4, 4, 4, 4]}
              >
                {chartData.map((entry) => (
                  <Cell
                    key={entry.feature}
                    fill={
                      entry.direction === "risk_increase"
                        ? "#EF4444"
                        : "#10B981"
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Alt Lejant */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#EF4444]" />
            <span className="text-slate-300">Riski Artırır</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#10B981]" />
            <span className="text-slate-300">Riski Azaltır (Koruyucu)</span>
          </span>
        </div>
        <span className="text-slate-500">
          Tooltip üzerinde ham SHAP ve sensör ölçümü gösterilir
        </span>
      </div>
    </section>
  );
}
