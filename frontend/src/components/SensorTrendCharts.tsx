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
  { key: "s4", shortLabel: "s4 (T50 LPT Sıc.)", color: "#F97316" },
  { key: "s11", shortLabel: "s11 (Ps30 Basınç)", color: "#38BDF8" },
  { key: "s2", shortLabel: "s2 (T24 LPC Sıc.)", color: "#F59E0B" },
  { key: "s7", shortLabel: "s7 (P30 Basınç)", color: "#A855F7" },
];

const NASA_SECONDARY_OPTIONS: readonly NasaSensorOption[] = [
  { key: "s15", shortLabel: "s15 (Bypass BPR)", color: "#10B981" },
  { key: "s9", shortLabel: "s9 (Çekirdek Nc)", color: "#EC4899" },
  { key: "s12", shortLabel: "s12 (Yakıt/Basınç)", color: "#38BDF8" },
  { key: "s20", shortLabel: "s20 (HPT Soğutma)", color: "#22D3EE" },
  { key: "s21", shortLabel: "s21 (LPT Soğutma)", color: "#84CC16" },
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

const DARK_TOOLTIP_STYLE = {
  backgroundColor: "#0B1120",
  borderColor: "#334155",
  borderRadius: "8px",
  fontSize: "12px",
  color: "#F1F5F9",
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
        // NASA seçili kanallar
        nasa_primary: toFiniteNumber(pt.sensors[primaryMeta.key]),
        nasa_secondary: toFiniteNumber(pt.sensors[secondaryMeta.key]),
        // AI4I kanalları (kanonik veya ham ESP32 anahtarlarıyla uyumlu)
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
        <Activity className="h-8 w-8 text-slate-600" />
        <h3 className="mt-3 text-sm font-semibold text-slate-200">
          Canlı Çoklu Sensör Zaman Serisi
        </h3>
        <p className="mt-1 max-w-md text-xs text-slate-400">
          Grafik çizimi için en az 2 döngü telemetri bekleniyor... (Mevcut:{" "}
          <span className="telemetry-num font-semibold text-slate-200">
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-400">
              <Gauge className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Sağlık Skoru &amp;{" "}
                {routedEngine === "nasa_rul"
                  ? "Kalan Faydalı Ömür (RUL)"
                  : "Arıza Riski (%)"}
                {" "}Trendi
              </h3>
              <p className="text-[11px] text-slate-400">
                Son{" "}
                <span className="telemetry-num font-semibold text-slate-200">
                  {chartRows.length}
                </span>{" "}
                döngü · Eşik çizgileri: Sarı (75) ve Kırmızı (40)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8]" />
              Sağlık (0–100)
            </span>
            {routedEngine === "nasa_rul" ? (
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" />
                RUL (0–125 döngü)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" />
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
              <defs>
                <linearGradient id="healthAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#38BDF8" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#38BDF8" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
              <XAxis
                dataKey="cycleLabel"
                tick={{ fill: "#94A3B8", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                minTickGap={20}
              />
              <YAxis
                yAxisId="health"
                domain={[0, 100]}
                tick={{ fill: "#38BDF8", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                width={42}
              />
              <YAxis
                yAxisId="target"
                orientation="right"
                domain={routedEngine === "nasa_rul" ? [0, 125] : [0, 100]}
                tick={{
                  fill: routedEngine === "nasa_rul" ? "#10B981" : "#EF4444",
                  fontSize: 11,
                }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                width={46}
              />
              <Tooltip
                contentStyle={DARK_TOOLTIP_STYLE}
                labelStyle={{ color: "#94A3B8", marginBottom: "4px" }}
              />
              <ReferenceLine
                yAxisId="health"
                y={75}
                stroke="#F59E0B"
                strokeDasharray="4 4"
                strokeWidth={1.2}
              />
              <ReferenceLine
                yAxisId="health"
                y={40}
                stroke="#EF4444"
                strokeDasharray="4 4"
                strokeWidth={1.2}
              />
              <Area
                yAxisId="health"
                type="monotone"
                dataKey="health_score"
                name="Sağlık Skoru"
                stroke="#38BDF8"
                strokeWidth={2}
                fill="url(#healthAreaGrad)"
                dot={false}
                isAnimationActive={false}
              />
              {routedEngine === "nasa_rul" ? (
                <Line
                  yAxisId="target"
                  type="monotone"
                  dataKey="predicted_rul"
                  name="Tahmini RUL (döngü)"
                  stroke="#10B981"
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
                  stroke="#EF4444"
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
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-orange-400" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Termal / Basınç Kanalı
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    {getSensorLabel(primaryMeta.key)}
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-orange-300 ring-1 ring-inset ring-slate-700">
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
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                    primaryMeta.key === opt.key
                      ? "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                      : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={{ fill: "#CBD5E1", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    width={58}
                    tickFormatter={(v: number) => v.toFixed(1)}
                  />
                  <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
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
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Hız / Akış Kanalı
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    {getSensorLabel(secondaryMeta.key)}
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-emerald-300 ring-1 ring-inset ring-slate-700">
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
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                    secondaryMeta.key === opt.key
                      ? "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                      : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={{ fill: "#CBD5E1", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    width={62}
                    tickFormatter={(v: number) =>
                      Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)
                    }
                  />
                  <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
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
          {/* AI4I Panel 1: Termal Profil (Ortam & Proses Sıcaklığı [K]) */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-amber-400" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Termal Profil (Kelvin Ölçeği)
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Ortam Hava Sıcaklığı &amp; Proses Sıcaklığı [K]
                  </p>
                </div>
              </div>
              {latestRow?.air_temp !== null &&
                latestRow?.process_temp !== null &&
                latestRow !== null && (
                  <span className="telemetry-num rounded bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-amber-300 ring-1 ring-inset ring-slate-700">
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={["auto", "auto"]}
                    tick={{ fill: "#CBD5E1", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    width={54}
                    tickFormatter={(v: number) => `${v.toFixed(1)}`}
                  />
                  <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Line
                    type="monotone"
                    dataKey="air_temp"
                    name="Hava Sıcaklığı [K]"
                    stroke="#38BDF8"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="process_temp"
                    name="Proses Sıcaklığı [K]"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* AI4I Panel 2: Mekanik Yük & Aşınma (Sol: Tork + Aşınma, Sağ: RPM) */}
          <section className="scada-panel p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-rose-400" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Mekanik Yük &amp; Aşınma Profili
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Sol: Tork [Nm] &amp; Takım Aşınması [dk] · Sağ: Dönüş Hızı
                    [rpm]
                  </p>
                </div>
              </div>
              {latestRow?.rpm !== null && latestRow !== null && (
                <span className="telemetry-num rounded bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-inset ring-slate-700">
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
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                  <XAxis
                    dataKey="cycleLabel"
                    tick={{ fill: "#94A3B8", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    minTickGap={22}
                  />
                  <YAxis
                    yAxisId="load"
                    domain={["auto", "auto"]}
                    tick={{ fill: "#F43F5E", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    width={46}
                  />
                  <YAxis
                    yAxisId="rpm"
                    orientation="right"
                    domain={["auto", "auto"]}
                    tick={{ fill: "#10B981", fontSize: 11 }}
                    axisLine={{ stroke: "#334155" }}
                    tickLine={{ stroke: "#334155" }}
                    width={52}
                  />
                  <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Line
                    yAxisId="load"
                    type="monotone"
                    dataKey="torque"
                    name="Tork [Nm]"
                    stroke="#F43F5E"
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
                    stroke="#F59E0B"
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
                    stroke="#10B981"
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
