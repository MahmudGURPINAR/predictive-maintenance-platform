import { Activity, Gauge, Thermometer, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSensorLabel } from "../constants/machines";
import type { RoutedEngine, SensorMap } from "../types/api";

export interface TelemetryPoint {
  cycle: number;
  timestamp: string;
  health_score: number;
  predicted_rul: number | null;
  failure_probability: number | null;
  sensors: SensorMap;
}

interface SensorTrendChartsProps {
  points: TelemetryPoint[];
  routedEngine: RoutedEngine;
}

interface NasaSensorOption {
  key: string;
  shortLabel: string;
  color: string;
}

const NASA_PRIMARY_OPTIONS: readonly NasaSensorOption[] = [
  { key: "s4", shortLabel: "s4 (T50 LPT Sıc.)", color: "var(--status-warning)" },
  { key: "s11", shortLabel: "s11 (Ps30 Basınç)", color: "var(--accent)" },
  { key: "s2", shortLabel: "s2 (T24 LPC Sıc.)", color: "var(--status-critical)" },
  { key: "s7", shortLabel: "s7 (P30 Basınç)", color: "var(--status-healthy)" },
];

const NASA_SECONDARY_OPTIONS: readonly NasaSensorOption[] = [
  { key: "s15", shortLabel: "s15 (Bypass BPR)", color: "var(--status-healthy)" },
  { key: "s9", shortLabel: "s9 (Çekirdek Nc)", color: "var(--accent)" },
  { key: "s12", shortLabel: "s12 (Yakıt/Basınç)", color: "var(--status-warning)" },
  { key: "s20", shortLabel: "s20 (HPT Soğutma)", color: "var(--accent)" },
  { key: "s21", shortLabel: "s21 (LPT Soğutma)", color: "var(--status-healthy)" },
];

function toFiniteNumber(value: number | string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function readAi4iSensor(
  sensors: SensorMap,
  canonical: string,
  rawFallback: string
): number | null {
  return toFiniteNumber(sensors[canonical] ?? sensors[rawFallback]);
}

const TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-elevated)",
  borderColor: "var(--border-subtle)",
  borderWidth: "1px",
  borderStyle: "solid" as const,
  borderRadius: "6px",
  fontSize: "12px",
  fontFamily: "var(--font-mono)",
  color: "var(--text-primary)",
  boxShadow: "none",
};

const AXIS_TICK_STYLE = {
  fill: "var(--text-secondary)",
  fontSize: 11,
  fontFamily: "var(--font-mono)",
};

export function SensorTrendCharts({
  points,
  routedEngine,
}: SensorTrendChartsProps) {
  const [primaryNasaSensor, setPrimaryNasaSensor] = useState<string>("s4");
  const [secondaryNasaSensor, setSecondaryNasaSensor] = useState<string>("s15");

  const primaryMeta =
    NASA_PRIMARY_OPTIONS.find((opt) => opt.key === primaryNasaSensor) ??
    NASA_PRIMARY_OPTIONS[0];
  const secondaryMeta =
    NASA_SECONDARY_OPTIONS.find((opt) => opt.key === secondaryNasaSensor) ??
    NASA_SECONDARY_OPTIONS[0];

  const chartRows = useMemo(() => {
    return points.map((pt, index) => {
      const failureRiskPct =
        pt.failure_probability !== null
          ? Number((pt.failure_probability * 100).toFixed(2))
          : null;

      return {
        idx: index + 1,
        cycle: pt.cycle,
        cycleLabel: `#${pt.cycle}`,
        health_score: Number(pt.health_score.toFixed(2)),
        predicted_rul:
          pt.predicted_rul !== null ? Number(pt.predicted_rul.toFixed(2)) : null,
        failure_risk_pct: failureRiskPct,
        nasa_primary: toFiniteNumber(pt.sensors[primaryMeta.key]),
        nasa_secondary: toFiniteNumber(pt.sensors[secondaryMeta.key]),
        air_temp: readAi4iSensor(pt.sensors, "air_temp", "Air temperature [K]"),
        process_temp: readAi4iSensor(
          pt.sensors,
          "process_temp",
          "Process temperature [K]"
        ),
        torque: readAi4iSensor(pt.sensors, "torque", "Torque [Nm]"),
        tool_wear: readAi4iSensor(pt.sensors, "tool_wear", "Tool wear [min]"),
        rpm: readAi4iSensor(pt.sensors, "rpm", "Rotational speed [rpm]"),
      };
    });
  }, [points, primaryMeta.key, secondaryMeta.key]);

  const latestRow = chartRows[chartRows.length - 1] ?? null;

  if (points.length < 2) {
    return (
      <section className="scada-panel flex flex-col items-center justify-center p-8 text-center">
        <Activity className="h-7 w-7 text-[var(--text-secondary)]" />
        <h3 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
          Canlı Çoklu Sensör Zaman Serisi
        </h3>
        <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
          Grafik çizimi için en az 2 döngü telemetri bekleniyor... (Mevcut:{" "}
          <span className="telemetry-num font-semibold text-[var(--text-primary)]">
            {points.length}
          </span>{" "}
          döngü). Sahte veri üretilmez; akış başladığında grafikler otomatik
          çizilir.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Grafik 1: Sağlık Skoru & Motor Hedef Trendi */}
      <section className="scada-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              <Gauge className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Sağlık Skoru &amp;{" "}
                {routedEngine === "nasa_rul"
                  ? "Kalan Faydalı Ömür (RUL)"
                  : "Arıza Riski (%)"}
                {" "}Trendi
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Son{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {chartRows.length}
                </span>{" "}
                döngü · Eşik çizgileri: Sarı (75) ve Kırmızı (40)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
              Sağlık (0–100)
            </span>
            {routedEngine === "nasa_rul" ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--status-healthy)]" />
                RUL (0–125 döngü)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--status-critical)]" />
                Arıza Riski (%0–100)
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 h-64 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartRows}
              margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey="cycleLabel"
                tick={AXIS_TICK_STYLE}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                minTickGap={20}
              />
              <YAxis
                yAxisId="health"
                domain={[0, 100]}
                tick={AXIS_TICK_STYLE}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                width={42}
              />
              <YAxis
                yAxisId="target"
                orientation="right"
                domain={routedEngine === "nasa_rul" ? [0, 125] : [0, 100]}
                tick={AXIS_TICK_STYLE}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                width={46}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{
                  color: "var(--text-secondary)",
                  marginBottom: "4px",
                }}
              />
              <ReferenceLine
                yAxisId="health"
                y={75}
                stroke="var(--status-warning)"
                strokeDasharray="4 4"
                strokeWidth={1.2}
              />
              <ReferenceLine
                yAxisId="health"
                y={40}
                stroke="var(--status-critical)"
                strokeDasharray="4 4"
                strokeWidth={1.2}
              />
              <Area
                yAxisId="health"
                type="monotone"
                dataKey="health_score"
                name="Sağlık Skoru"
                stroke="var(--accent)"
                strokeWidth={2}
                fill="var(--accent)"
                fillOpacity={0.08}
                dot={false}
                isAnimationActive={false}
              />
              {routedEngine === "nasa_rul" ? (
                <Line
                  yAxisId="target"
                  type="monotone"
                  dataKey="predicted_rul"
                  name="Tahmini RUL (döngü)"
                  stroke="var(--status-healthy)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ) : (
                <Line
                  yAxisId="target"
                  type="monotone"
                  dataKey="failure_risk_pct"
                  name="Arıza Riski (%)"
                  stroke="var(--status-critical)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Grafik 2: Motor A (NASA) veya Motor B (AI4I) Çoklu Sensör Zaman Serileri */}
      {routedEngine === "nasa_rul" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* NASA Panel 1: Termal & Basınç */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-[var(--status-warning)]" />
                <div>
                  <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Termal / Basınç Kanalı
                  </h4>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {getSensorLabel(primaryMeta.key)}
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)]">
                {latestRow?.nasa_primary !== null &&
                latestRow?.nasa_primary !== undefined
                  ? latestRow.nasa_primary.toFixed(2)
                  : "—"}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {NASA_PRIMARY_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setPrimaryNasaSensor(opt.key)}
                  className={`telemetry-num rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    primaryMeta.key === opt.key
                      ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>

            <div className="mt-3 h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartRows}
                  margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    width={58}
                    tickFormatter={(v: number) => v.toFixed(1)}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Line
                    type="monotone"
                    dataKey="nasa_primary"
                    name={primaryMeta.shortLabel}
                    stroke={primaryMeta.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* NASA Panel 2: Hız & Akış */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[var(--status-healthy)]" />
                <div>
                  <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Hız / Akış Kanalı
                  </h4>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {getSensorLabel(secondaryMeta.key)}
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)]">
                {latestRow?.nasa_secondary !== null &&
                latestRow?.nasa_secondary !== undefined
                  ? latestRow.nasa_secondary.toFixed(3)
                  : "—"}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {NASA_SECONDARY_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSecondaryNasaSensor(opt.key)}
                  className={`telemetry-num rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    secondaryMeta.key === opt.key
                      ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>

            <div className="mt-3 h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartRows}
                  margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    width={62}
                    tickFormatter={(v: number) =>
                      Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)
                    }
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Line
                    type="monotone"
                    dataKey="nasa_secondary"
                    name={secondaryMeta.shortLabel}
                    stroke={secondaryMeta.color}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      ) : (
        /* Motor B (AI4I 2020): Termal Profil + Mekanik Yük & Aşınma */
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* AI4I Panel 1: Termal Profil */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-[var(--status-warning)]" />
                <div>
                  <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Termal Profil (Kelvin Ölçeği)
                  </h4>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Ortam Hava Sıcaklığı &amp; Proses Sıcaklığı [K]
                  </p>
                </div>
              </div>
              {latestRow?.air_temp !== null &&
                latestRow?.process_temp !== null &&
                latestRow !== null && (
                  <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    ΔT:{" "}
                    {(
                      (latestRow.process_temp ?? 0) - (latestRow.air_temp ?? 0)
                    ).toFixed(1)}{" "}
                    K
                  </span>
                )}
            </div>

            <div className="mt-3 h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartRows}
                  margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    width={54}
                    tickFormatter={(v: number) => `${v.toFixed(1)}`}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend
                    wrapperStyle={{
                      fontSize: "11px",
                      color: "var(--text-secondary)",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="air_temp"
                    name="Hava Sıcaklığı [K]"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="process_temp"
                    name="Proses Sıcaklığı [K]"
                    stroke="var(--status-warning)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* AI4I Panel 2: Mekanik Yük & Aşınma */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-[var(--status-critical)]" />
                <div>
                  <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Mekanik Yük &amp; Aşınma Profili
                  </h4>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Sol: Tork [Nm] &amp; Takım Aşınması [dk] · Sağ: Dönüş Hızı
                    [rpm]
                  </p>
                </div>
              </div>
              {latestRow?.rpm !== null && latestRow !== null && (
                <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                  {latestRow.rpm.toFixed(0)} rpm
                </span>
              )}
            </div>

            <div className="mt-3 h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartRows}
                  margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border-subtle)"
                  />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    minTickGap={22}
                  />
                  <YAxis
                    yAxisId="load"
                    domain={["auto", "auto"]}
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    width={46}
                  />
                  <YAxis
                    yAxisId="rpm"
                    orientation="right"
                    domain={["auto", "auto"]}
                    tick={AXIS_TICK_STYLE}
                    axisLine={{ stroke: "var(--border-subtle)" }}
                    tickLine={{ stroke: "var(--border-subtle)" }}
                    width={52}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend
                    wrapperStyle={{
                      fontSize: "11px",
                      color: "var(--text-secondary)",
                    }}
                  />
                  <Line
                    yAxisId="load"
                    type="monotone"
                    dataKey="torque"
                    name="Tork [Nm]"
                    stroke="var(--status-critical)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="load"
                    type="monotone"
                    dataKey="tool_wear"
                    name="Takım Aşınması [dk]"
                    stroke="var(--status-warning)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="rpm"
                    type="monotone"
                    dataKey="rpm"
                    name="Dönüş Hızı [rpm]"
                    stroke="var(--status-healthy)"
                    strokeWidth={1.8}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
