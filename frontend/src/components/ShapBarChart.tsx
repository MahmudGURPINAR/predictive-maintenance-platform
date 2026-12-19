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
    <div className="max-w-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]">
      <p className="font-semibold text-[var(--text-primary)]">{item.label}</p>
      <p className="telemetry-num mt-0.5 text-[11px] text-[var(--text-secondary)]">
        Özellik: {item.feature}
      </p>

      <div className="mt-2 space-y-1 border-t border-[var(--border-subtle)] pt-2">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Risk Yönü:</span>
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              isRiskIncrease
                ? "text-[var(--status-critical)]"
                : "text-[var(--status-healthy)]"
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
          <span className="text-[var(--text-secondary)]">Ham SHAP Değeri:</span>
          <span className="telemetry-num font-semibold text-[var(--text-primary)]">
            {item.shap_value >= 0 ? "+" : ""}
            {item.shap_value.toFixed(4)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Sensör Ölçümü:</span>
          <span className="telemetry-num font-semibold text-[var(--accent)]">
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <BrainCircuit className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
              {title}
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Sağa (+) kırmızı çubuklar riski artırır; sola (−) yeşil çubuklar
              riski azaltır
            </p>
          </div>
        </div>

        <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
          {explainerTag}
        </span>
      </div>

      {/* Grafik Gövdesi */}
      {chartData.length === 0 ? (
        <div
          className={`mt-4 flex ${
            compact ? "h-52" : "h-64"
          } flex-col items-center justify-center rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 text-center`}
        >
          <BrainCircuit className="h-6 w-6 text-[var(--text-secondary)]" />
          <p className="mt-2 text-xs font-medium text-[var(--text-secondary)]">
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
                stroke="var(--border-subtle)"
                horizontal={false}
              />
              <XAxis
                type="number"
                domain={xDomain}
                tick={{
                  fill: "var(--text-secondary)",
                  fontSize: 11,
                  fontFamily: "var(--font-mono)",
                }}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                tickFormatter={(val: number) =>
                  Math.abs(val) < 0.0005 ? "0" : val.toFixed(2)
                }
              />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={compact ? 148 : 196}
                tick={{
                  fill: "var(--text-primary)",
                  fontSize: 11,
                  fontFamily: "var(--font-sans)",
                }}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={false}
              />
              <ReferenceLine
                x={0}
                stroke="var(--border-strong)"
                strokeWidth={1.5}
              />
              <Tooltip
                cursor={{ fill: "rgba(128, 128, 128, 0.08)" }}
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
                        ? "var(--status-critical)"
                        : "var(--status-healthy)"
                    }
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Alt Lejant */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[var(--status-critical)]" />
            <span className="text-[var(--text-primary)]">Riski Artırır</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[var(--status-healthy)]" />
            <span className="text-[var(--text-primary)]">
              Riski Azaltır (Koruyucu)
            </span>
          </span>
        </div>
        <span>Tooltip üzerinde ham SHAP ve sensör ölçümü gösterilir</span>
      </div>
    </section>
  );
}
