import {
  AlertCircle,
  Clock,
  Copy,
  Database,
  Flame,
  Loader2,
  SlidersHorizontal,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FAULT_CLASS_LABELS,
  formatHealthStatusLabel,
  getSensorLabel,
  getStatusBadgeStyle,
} from "../constants/machines";
import { postWhatIf } from "../services/api";
import type {
  PredictionResult,
  RoutedEngine,
  SensorMap,
  WhatIfResponse,
} from "../types/api";
import { MaintenanceRecipeCard } from "./MaintenanceRecipeCard";
import { ShapBarChart } from "./ShapBarChart";

interface WhatIfSimulatorPanelProps {
  machines: Record<string, PredictionResult>;
  selectedMachineId: string;
}

type ProductType = "L" | "M" | "H";

interface Ai4iSensorsState {
  type: ProductType;
  air_temp: number;
  process_temp: number;
  rpm: number;
  torque: number;
  tool_wear: number;
}

interface NasaSensorsState {
  op1: number;
  op2: number;
  s2: number;
  s3: number;
  s4: number;
  s6: number;
  s7: number;
  s8: number;
  s9: number;
  s11: number;
  s12: number;
  s13: number;
  s14: number;
  s15: number;
  s17: number;
  s20: number;
  s21: number;
}

// data/processed/ai4i_sim_profiles.json kaynaklı gerçek görülmemiş test satırları
const AI4I_PRESETS: readonly {
  id: string;
  label: string;
  tone: "green" | "yellow" | "red";
  values: Ai4iSensorsState;
}[] = [
  {
    id: "healthy",
    label: "Sağlıklı",
    tone: "green",
    values: {
      type: "L",
      air_temp: 299.2,
      process_temp: 308.2,
      rpm: 1466,
      torque: 41.3,
      tool_wear: 8,
    },
  },
  {
    id: "thermal",
    label: "Termal Risk (HDF)",
    tone: "yellow",
    values: {
      type: "L",
      air_temp: 302.5,
      process_temp: 310.8,
      rpm: 1350,
      torque: 48.0,
      tool_wear: 120,
    },
  },
  {
    id: "critical",
    label: "Kritik Aşınma (OSF)",
    tone: "red",
    values: {
      type: "L",
      air_temp: 299.6,
      process_temp: 310.9,
      rpm: 1229,
      torque: 65.2,
      tool_wear: 209,
    },
  },
];

// Eğitimde görülmemiş test/doğrulama motorlarından tam 17 aktif kanallı gerçek NASA satırları
const NASA_PRESETS: readonly {
  id: string;
  label: string;
  tone: "green" | "yellow" | "red";
  values: NasaSensorsState;
}[] = [
  {
    id: "healthy",
    label: "Sağlıklı Türbin",
    tone: "green",
    values: {
      op1: 0.0013,
      op2: 0.0003,
      s2: 642.59,
      s3: 1595.9,
      s4: 1409.64,
      s6: 21.61,
      s7: 553.36,
      s8: 2388.04,
      s9: 9074.24,
      s11: 47.37,
      s12: 522.03,
      s13: 2388.02,
      s14: 8155.74,
      s15: 8.4482,
      s17: 393.0,
      s20: 38.81,
      s21: 23.2861,
    },
  },
  {
    id: "maintenance",
    label: "Yavaş Aşınan / Bakım",
    tone: "yellow",
    values: {
      op1: -0.0011,
      op2: -0.0001,
      s2: 643.74,
      s3: 1600.38,
      s4: 1427.49,
      s6: 21.61,
      s7: 551.77,
      s8: 2388.29,
      s9: 9036.27,
      s11: 48.13,
      s12: 519.44,
      s13: 2388.25,
      s14: 8122.11,
      s15: 8.5158,
      s17: 397.0,
      s20: 38.62,
      s21: 23.0641,
    },
  },
  {
    id: "critical",
    label: "Kritik Türbin",
    tone: "red",
    values: {
      op1: -0.0002,
      op2: -0.0004,
      s2: 644.26,
      s3: 1610.89,
      s4: 1430.32,
      s6: 21.61,
      s7: 550.99,
      s8: 2388.15,
      s9: 9153.32,
      s11: 48.22,
      s12: 519.76,
      s13: 2388.16,
      s14: 8211.76,
      s15: 8.5477,
      s17: 397.0,
      s20: 38.53,
      s21: 23.1291,
    },
  },
];

const NASA_SLIDER_SPECS: readonly {
  key: keyof NasaSensorsState;
  min: number;
  max: number;
  step: number;
  decimals: number;
}[] = [
  { key: "s4", min: 1385, max: 1440, step: 0.1, decimals: 2 },
  { key: "s11", min: 46.8, max: 48.5, step: 0.01, decimals: 2 },
  { key: "s15", min: 8.32, max: 8.58, step: 0.001, decimals: 4 },
  { key: "s7", min: 549.8, max: 556.0, step: 0.05, decimals: 2 },
  { key: "s12", min: 518.7, max: 523.4, step: 0.05, decimals: 2 },
  { key: "s9", min: 9020, max: 9240, step: 0.5, decimals: 2 },
];

const AI4I_SLIDER_SPECS: readonly {
  key: Exclude<keyof Ai4iSensorsState, "type">;
  min: number;
  max: number;
  step: number;
  decimals: number;
  unit: string;
}[] = [
  { key: "air_temp", min: 295, max: 305, step: 0.1, decimals: 1, unit: "K" },
  {
    key: "process_temp",
    min: 305,
    max: 315,
    step: 0.1,
    decimals: 1,
    unit: "K",
  },
  { key: "rpm", min: 1150, max: 2900, step: 5, decimals: 0, unit: "rpm" },
  { key: "torque", min: 3.5, max: 77.0, step: 0.5, decimals: 1, unit: "Nm" },
  { key: "tool_wear", min: 0, max: 255, step: 1, decimals: 0, unit: "dk" },
];

const NASA_REQUIRED_KEYS: readonly (keyof NasaSensorsState)[] = [
  "op1",
  "op2",
  "s2",
  "s3",
  "s4",
  "s6",
  "s7",
  "s8",
  "s9",
  "s11",
  "s12",
  "s13",
  "s14",
  "s15",
  "s17",
  "s20",
  "s21",
];

function toNum(value: number | string | undefined, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function toProductType(raw: number | string | undefined): ProductType {
  if (raw === "M" || raw === "H" || raw === "L") {
    return raw;
  }
  if (raw === 1) return "M";
  if (raw === 2) return "H";
  return "L";
}

function buildAi4iPayload(state: Ai4iSensorsState): SensorMap {
  return {
    type: state.type,
    air_temp: state.air_temp,
    process_temp: state.process_temp,
    rpm: state.rpm,
    torque: state.torque,
    tool_wear: state.tool_wear,
  };
}

function buildNasaPayload(state: NasaSensorsState): SensorMap {
  const payload: SensorMap = {};
  for (const key of NASA_REQUIRED_KEYS) {
    payload[key] = state[key];
  }
  return payload;
}

function presetDotClass(tone: "green" | "yellow" | "red"): string {
  if (tone === "green") return "bg-[var(--status-healthy)]";
  if (tone === "yellow") return "bg-[var(--status-warning)]";
  return "bg-[var(--status-critical)]";
}

export function WhatIfSimulatorPanel({
  machines,
  selectedMachineId,
}: WhatIfSimulatorPanelProps) {
  const [engine, setEngine] = useState<RoutedEngine>("ai4i_fault");
  const [ai4iState, setAi4iState] = useState<Ai4iSensorsState>(
    AI4I_PRESETS[0].values
  );
  const [nasaState, setNasaState] = useState<NasaSensorsState>(
    NASA_PRESETS[0].values
  );

  const [result, setResult] = useState<WhatIfResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef<number>(0);
  const isFirstRunRef = useRef<boolean>(true);

  const liveSelected = machines[selectedMachineId];
  const canCopyLive = Boolean(
    liveSelected && liveSelected.routed_engine === engine
  );

  // Debounced (200 ms) ve stale-response korumalı gerçek POST /api/v1/what-if çağrısı
  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const delayMs = isFirstRunRef.current ? 0 : 200;
    isFirstRunRef.current = false;

    const timerId = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const sensors =
          engine === "ai4i_fault"
            ? buildAi4iPayload(ai4iState)
            : buildNasaPayload(nasaState);

        const response = await postWhatIf(
          {
            source_type: engine,
            sensors,
            machine_id:
              engine === "ai4i_fault" ? "WHAT-IF-AI4I" : "WHAT-IF-NASA",
            cycle: 1,
          },
          controller.signal
        );

        if (requestSeqRef.current === seq) {
          setResult(response);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (requestSeqRef.current === seq) {
          setError(
            err instanceof Error
              ? err.message
              : "What-If simülasyonu çalıştırılamadı."
          );
        }
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [engine, ai4iState, nasaState]);

  const handleCopyFromLive = () => {
    if (!liveSelected || liveSelected.routed_engine !== engine) {
      return;
    }
    const s = liveSelected.sensors;
    if (engine === "ai4i_fault") {
      const base = AI4I_PRESETS[0].values;
      setAi4iState({
        type: toProductType(s.type ?? s.Type ?? s.type_code),
        air_temp: Number(
          toNum(s.air_temp ?? s["Air temperature [K]"], base.air_temp).toFixed(
            1
          )
        ),
        process_temp: Number(
          toNum(
            s.process_temp ?? s["Process temperature [K]"],
            base.process_temp
          ).toFixed(1)
        ),
        rpm: Math.round(
          toNum(s.rpm ?? s["Rotational speed [rpm]"], base.rpm)
        ),
        torque: Number(
          toNum(s.torque ?? s["Torque [Nm]"], base.torque).toFixed(1)
        ),
        tool_wear: Math.round(
          toNum(s.tool_wear ?? s["Tool wear [min]"], base.tool_wear)
        ),
      });
    } else {
      const base = NASA_PRESETS[0].values;
      const next: NasaSensorsState = { ...base };
      for (const key of NASA_REQUIRED_KEYS) {
        next[key] = toNum(s[key], base[key]);
      }
      setNasaState(next);
    }
  };

  const derivedAi4i = useMemo(() => {
    const tempDiff = ai4iState.process_temp - ai4iState.air_temp;
    const mechPower = ai4iState.torque * ai4iState.rpm;
    const wearTorque = ai4iState.tool_wear * ai4iState.torque;
    return { tempDiff, mechPower, wearTorque };
  }, [ai4iState]);

  const statusStyle = getStatusBadgeStyle(result?.color);

  return (
    <section
      aria-label="What-If Sensör Simülatörü"
      className="scada-panel space-y-5 p-4 sm:p-6"
    >
      {/* Üst Başlık ve Motor Seçici */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                What-If İnteraktif Sensör &amp; XAI Simülatörü
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                <Database className="h-3 w-3" />
                DB&apos;ye Yazılmaz (Simülasyon)
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Sensör sürgülerini değiştirerek gerçek ML motorlarından anlık
              sağlık skoru, SHAP kök neden analizi ve bakım reçetesi üretin (
              <span className="telemetry-num">POST /api/v1/what-if</span>).
            </p>
          </div>
        </div>

        {/* Motor A / Motor B Geçişi */}
        <div
          role="group"
          aria-label="What-If Motor Seçimi"
          className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
        >
          <button
            type="button"
            onClick={() => setEngine("ai4i_fault")}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              engine === "ai4i_fault"
                ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            <span>Motor B — AI4I Tezgah</span>
          </button>
          <button
            type="button"
            onClick={() => setEngine("nasa_rul")}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              engine === "nasa_rul"
                ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            <span>Motor A — NASA Türbin</span>
          </button>
        </div>
      </div>

      {/* Ana 12 Sütunlu Yerleşim */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Sol Sütun: Ön-Ayarlar & İnteraktif Sürgüler */}
        <div className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 xl:col-span-5">
          {/* Gerçek Test Ön-Ayarları + Canlı Makineden Kopyala */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              Gerçek Test Veri Ön-Ayarları
            </p>
            <div className="flex flex-wrap gap-1.5">
              {engine === "ai4i_fault"
                ? AI4I_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setAi4iState(preset.values)}
                      className="scada-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${presetDotClass(preset.tone)}`}
                      />
                      <span>{preset.label}</span>
                    </button>
                  ))
                : NASA_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setNasaState(preset.values)}
                      className="scada-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${presetDotClass(preset.tone)}`}
                      />
                      <span>{preset.label}</span>
                    </button>
                  ))}

              {canCopyLive && (
                <button
                  type="button"
                  onClick={handleCopyFromLive}
                  className="scada-btn inline-flex items-center gap-1.5 border-[var(--accent-border)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent)]"
                  title={`Seçili canlı makinenin (${selectedMachineId}) anlık sensörlerini kopyala`}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Canlıdan Kopyala ({selectedMachineId})</span>
                </button>
              )}
            </div>
          </div>

          {/* Motor B (AI4I) Sürgüleri */}
          {engine === "ai4i_fault" ? (
            <div className="space-y-3.5">
              {/* Ürün Kalite Tipi (L / M / H) */}
              <div className="scada-inset flex items-center justify-between gap-2 px-3 py-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Ürün Kalite Tipi
                </span>
                <div className="inline-flex gap-1">
                  {(["L", "M", "H"] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() =>
                        setAi4iState((prev) => ({ ...prev, type: tier }))
                      }
                      className={`telemetry-num rounded-md border px-3 py-1 text-xs font-semibold transition-colors ${
                        ai4iState.type === tier
                          ? "border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5 Sensör Sürgüsü */}
              <div className="space-y-2.5">
                {AI4I_SLIDER_SPECS.map((spec) => {
                  const val = ai4iState[spec.key];
                  return (
                    <div
                      key={spec.key}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label
                          htmlFor={`whatif-ai4i-${spec.key}`}
                          className="font-medium text-[var(--text-primary)]"
                        >
                          {getSensorLabel(spec.key)}
                        </label>
                        <span className="telemetry-num font-semibold text-[var(--accent)]">
                          {val.toFixed(spec.decimals)} {spec.unit}
                        </span>
                      </div>
                      <input
                        id={`whatif-ai4i-${spec.key}`}
                        type="range"
                        min={spec.min}
                        max={spec.max}
                        step={spec.step}
                        value={val}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (Number.isFinite(num)) {
                            setAi4iState((prev) => ({
                              ...prev,
                              [spec.key]: num,
                            }));
                          }
                        }}
                        className="mt-2 h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                      />
                      <div className="telemetry-num mt-1 flex justify-between text-[10px] text-[var(--text-secondary)]">
                        <span>{spec.min}</span>
                        <span>{spec.max}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Türetilen Fiziksel Özellik Önizlemesi */}
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Türetilen Fiziksel Özellikler (Canlı Hesap)
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <div className="scada-inset px-2 py-1.5">
                    <p className="telemetry-num text-[10px] text-[var(--text-secondary)]">
                      temp_diff
                    </p>
                    <p className="telemetry-num mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
                      {derivedAi4i.tempDiff.toFixed(1)} K
                    </p>
                  </div>
                  <div className="scada-inset px-2 py-1.5">
                    <p className="telemetry-num text-[10px] text-[var(--text-secondary)]">
                      mech_power
                    </p>
                    <p className="telemetry-num mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
                      {derivedAi4i.mechPower.toFixed(0)}
                    </p>
                  </div>
                  <div className="scada-inset px-2 py-1.5">
                    <p className="telemetry-num text-[10px] text-[var(--text-secondary)]">
                      wear_torque
                    </p>
                    <p className="telemetry-num mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
                      {derivedAi4i.wearTorque.toFixed(0)}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Motor A (NASA) 6 Baskın Sensör Sürgüsü (17 Kanal Tam Gönderim) */
            <div className="space-y-2.5">
              {NASA_SLIDER_SPECS.map((spec) => {
                const val = nasaState[spec.key];
                return (
                  <div
                    key={spec.key}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label
                        htmlFor={`whatif-nasa-${spec.key}`}
                        className="truncate font-medium text-[var(--text-primary)]"
                        title={getSensorLabel(spec.key)}
                      >
                        <span className="telemetry-num mr-1.5 text-[var(--accent)]">
                          {spec.key}
                        </span>
                        {getSensorLabel(spec.key)}
                      </label>
                      <span className="telemetry-num shrink-0 font-semibold text-[var(--accent)]">
                        {val.toFixed(spec.decimals)}
                      </span>
                    </div>
                    <input
                      id={`whatif-nasa-${spec.key}`}
                      type="range"
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      value={val}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (Number.isFinite(num)) {
                          setNasaState((prev) => ({
                            ...prev,
                            [spec.key]: num,
                          }));
                        }
                      }}
                      className="mt-2 h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                    />
                    <div className="telemetry-num mt-1 flex justify-between text-[10px] text-[var(--text-secondary)]">
                      <span>{spec.min}</span>
                      <span>{spec.max}</span>
                    </div>
                  </div>
                );
              })}

              <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                Kalan 11 aktif NASA kanalı (op1/op2, s2, s3, s6, s8, s13, s14,
                s17, s20, s21) seçili ön-ayardan korunarak Backend&apos;e daima{" "}
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  17/17
                </span>{" "}
                tam sensör sözleşmesi gönderilir.
              </p>
            </div>
          )}
        </div>

        {/* Sağ Sütun: Gerçek ML Tahmin Özeti + Ortak SHAP Grafiği + Ortak Bakım Reçetesi */}
        <div className="space-y-4 xl:col-span-7">
          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--status-critical)]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Tahmin Özet Kartı */}
          <div
            className={`rounded-lg border bg-[var(--bg-canvas)] p-4 ${statusStyle.border}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${statusStyle.badge}`}
                >
                  <span className={`h-2 w-2 rounded-full ${statusStyle.dot}`} />
                  {formatHealthStatusLabel(result?.status)}
                </span>
                {result && (
                  <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                    persisted: false
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                {loading && (
                  <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Hesaplanıyor...
                  </span>
                )}
                {result && (
                  <span className="telemetry-num inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {result.inference_ms.toFixed(1)} ms
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {/* Sağlık Skoru */}
              <div className="scada-inset px-3.5 py-3">
                <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Sağlık Skoru
                </p>
                <p
                  className={`telemetry-num mt-1 text-2xl font-semibold ${statusStyle.text}`}
                >
                  {result ? result.health_score.toFixed(1) : "—"}
                  {result && (
                    <span className="text-xs font-normal text-[var(--text-secondary)]">
                      {" "}
                      / 100
                    </span>
                  )}
                </p>
              </div>

              {/* Motor A RUL veya Motor B Arıza Olasılığı */}
              {engine === "nasa_rul" ? (
                <div className="scada-inset px-3.5 py-3 sm:col-span-2">
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Tahmini Kalan Faydalı Ömür (PyTorch LSTM)
                  </p>
                  <p className="telemetry-num mt-1 text-2xl font-semibold text-[var(--text-primary)]">
                    {result && result.predicted_rul !== null
                      ? `${result.predicted_rul.toFixed(1)} / 125 döngü`
                      : "—"}
                  </p>
                </div>
              ) : (
                <>
                  <div className="scada-inset px-3.5 py-3">
                    <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Arıza Olasılığı (Eşik:{" "}
                      <span className="telemetry-num">
                        {result?.optimal_threshold?.toFixed(2) ?? "0.09"}
                      </span>
                      )
                    </p>
                    <p className="telemetry-num mt-1 text-2xl font-semibold text-[var(--text-primary)]">
                      {result && result.failure_probability !== null
                        ? `%${(result.failure_probability * 100).toFixed(1)}`
                        : "—"}
                    </p>
                  </div>

                  <div className="scada-inset px-3.5 py-3">
                    <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                      5-Sınıf Arıza Teşhisi
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {result?.fault_class ? (
                        <>
                          <span
                            className={`telemetry-num rounded-md border px-2 py-0.5 text-xs font-semibold ${
                              result.fault_class === "Normal"
                                ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--status-healthy)]"
                                : "border-[color-mix(in_srgb,var(--status-critical)_42%,var(--border-subtle))] bg-[var(--bg-surface)] text-[var(--status-critical)]"
                            }`}
                          >
                            {result.fault_class}
                          </span>
                          <span className="truncate text-[11px] text-[var(--text-secondary)]">
                            {FAULT_CLASS_LABELS[result.fault_class]}
                          </span>
                        </>
                      ) : (
                        <span className="telemetry-num text-[var(--text-secondary)]">
                          —
                        </span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Ortak SHAP & Bakım Reçetesi Bileşenleri */}
          <ShapBarChart
            contributors={result?.top_shap ?? []}
            routedEngine={result?.routed_engine ?? engine}
            title="What-If Anlık SHAP Kök Neden Katkıları (İlk 5)"
            compact
          />

          <MaintenanceRecipeCard
            recipe={result?.recipe}
            status={result?.status}
            faultClass={result?.fault_class}
            compact
          />
        </div>
      </div>
    </section>
  );
}
