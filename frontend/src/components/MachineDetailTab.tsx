import {
  Activity,
  AlertTriangle,
  Bell,
  Clock,
  Cpu,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FAULT_CLASS_LABELS,
  MACHINE_CATALOG,
  MACHINE_MAP,
  type MachineMeta,
  type TabId,
  formatHealthStatusLabel,
  getSensorLabel,
  getSeverityStyle,
  getStatusBadgeStyle,
} from "../constants/machines";
import { fetchAlarms, fetchRecentTelemetry } from "../services/api";
import type {
  AlarmOut,
  PredictionResult,
  RoutedEngine,
  SimulatorStatusResponse,
  TelemetryRecentItem,
} from "../types/api";
import { MaintenanceRecipeCard } from "./MaintenanceRecipeCard";
import { SensorTrendCharts, type TelemetryPoint } from "./SensorTrendCharts";
import { ShapBarChart } from "./ShapBarChart";

interface MachineDetailTabProps {
  selectedMachineId: string;
  onSelectMachine: (machineId: string) => void;
  machines: Record<string, PredictionResult>;
  machineHistory: Record<string, PredictionResult[]>;
  liveAlarms: AlarmOut[];
  simulatorStatus: SimulatorStatusResponse | null;
  onNavigateTab?: (tab: TabId) => void;
}

const CATALOG_ID_SET = new Set(MACHINE_CATALOG.map((m) => m.machine_id));
const MAX_POINTS = 60;

function formatAlarmTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return date.toLocaleString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

function buildFallbackMeta(
  machineId: string,
  pred?: PredictionResult
): MachineMeta {
  const routed: RoutedEngine = pred?.routed_engine ?? "ai4i_fault";
  return {
    machine_id: machineId,
    display_name: `Harici IoT Cihazı (${machineId})`,
    subtitle: "Harici ESP32 / IoT Telemetri Akışı",
    source_type: routed,
    engine_label:
      routed === "nasa_rul"
        ? "Harici IoT → Motor A (Turbofan RUL)"
        : "Harici IoT → Motor B (Arıza Teşhisi)",
    profile_hint: "Sağlıklı",
    key_sensors:
      routed === "nasa_rul"
        ? ["s4", "s11", "s15", "s9"]
        : ["torque", "rpm", "tool_wear", "process_temp"],
  };
}

export function MachineDetailTab({
  selectedMachineId,
  onSelectMachine,
  machines,
  machineHistory,
  liveAlarms,
  simulatorStatus,
  onNavigateTab,
}: MachineDetailTabProps) {
  const [hydratedTelemetry, setHydratedTelemetry] = useState<
    TelemetryRecentItem[]
  >([]);
  const [hydratedAlarms, setHydratedAlarms] = useState<AlarmOut[]>([]);
  const [hydrating, setHydrating] = useState<boolean>(false);
  const [hydrateError, setHydrateError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  // Stale-request korumalı SQLite geçmiş hidrasyonu (selectedMachineId değiştiğinde veya manuel yenilemede)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    setHydratedTelemetry([]);
    setHydratedAlarms([]);
    setHydrating(true);
    setHydrateError(null);

    Promise.all([
      fetchRecentTelemetry(
        { machine_id: selectedMachineId, limit: MAX_POINTS },
        controller.signal
      ),
      fetchAlarms(
        { machine_id: selectedMachineId, limit: 50 },
        controller.signal
      ),
    ])
      .then(([recentRes, alarmsRes]) => {
        if (cancelled) {
          return;
        }
        // Backend DESC döndürür -> grafiğe kronolojik (en eski -> en yeni) ver
        const chronological = [...recentRes.items].reverse();
        setHydratedTelemetry(chronological);
        setHydratedAlarms(alarmsRes.items);
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setHydrateError(
          err instanceof Error
            ? err.message
            : "SQLite geçmiş verileri yüklenemedi."
        );
      })
      .finally(() => {
        if (!cancelled) {
          setHydrating(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedMachineId, reloadNonce]);

  // Simülatör sıfırlandığında (idle + boş machines) hidrate edilmiş eski verileri temizle
  const liveFleetCount = Object.keys(machines).length;
  useEffect(() => {
    if (simulatorStatus?.state === "idle" && liveFleetCount === 0) {
      setHydratedTelemetry([]);
      setHydratedAlarms([]);
    }
  }, [simulatorStatus?.state, liveFleetCount]);

  const handleManualReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  // Seçici barda gösterilecek tüm makineler (6 katalog + varsa harici canlı IoT)
  const selectorMachines = useMemo(() => {
    const externalList = Object.values(machines)
      .filter((p) => !CATALOG_ID_SET.has(p.machine_id))
      .sort((a, b) => a.machine_id.localeCompare(b.machine_id))
      .map((p) => buildFallbackMeta(p.machine_id, p));

    return [...MACHINE_CATALOG, ...externalList];
  }, [machines]);

  const livePrediction = machines[selectedMachineId];
  const latestHydrated =
    hydratedTelemetry.length > 0
      ? hydratedTelemetry[hydratedTelemetry.length - 1]
      : null;

  const selectedMeta =
    MACHINE_MAP[selectedMachineId] ??
    buildFallbackMeta(selectedMachineId, livePrediction);

  const routedEngine: RoutedEngine =
    livePrediction?.routed_engine ??
    latestHydrated?.routed_engine ??
    selectedMeta.source_type;

  // Kronolojik birleştirilmiş telemetri noktaları (SQLite + canlı WS, tekilleştirilmiş, max 60)
  const mergedPoints = useMemo<TelemetryPoint[]>(() => {
    const map = new Map<string, TelemetryPoint>();

    for (const row of hydratedTelemetry) {
      const key = `${row.timestamp}::${row.cycle}`;
      map.set(key, {
        cycle: row.cycle,
        timestamp: row.timestamp,
        health_score: row.health_score,
        predicted_rul: row.predicted_rul,
        failure_probability: row.failure_probability,
        sensors: row.sensors,
      });
    }

    const wsPoints = machineHistory[selectedMachineId] ?? [];
    for (const pt of wsPoints) {
      const key = `${pt.timestamp}::${pt.cycle}`;
      map.set(key, {
        cycle: pt.cycle,
        timestamp: pt.timestamp,
        health_score: pt.health_score,
        predicted_rul: pt.predicted_rul,
        failure_probability: pt.failure_probability,
        sensors: pt.sensors,
      });
    }

    if (livePrediction) {
      const key = `${livePrediction.timestamp}::${livePrediction.cycle}`;
      map.set(key, {
        cycle: livePrediction.cycle,
        timestamp: livePrediction.timestamp,
        health_score: livePrediction.health_score,
        predicted_rul: livePrediction.predicted_rul,
        failure_probability: livePrediction.failure_probability,
        sensors: livePrediction.sensors,
      });
    }

    const sorted = Array.from(map.values()).sort((a, b) => {
      const tDiff =
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
      if (!Number.isNaN(tDiff) && tDiff !== 0) {
        return tDiff;
      }
      return a.cycle - b.cycle;
    });

    if (sorted.length > MAX_POINTS) {
      return sorted.slice(sorted.length - MAX_POINTS);
    }
    return sorted;
  }, [hydratedTelemetry, machineHistory, selectedMachineId, livePrediction]);

  // Seçili makineye ait birleştirilmiş alarm geçmişi (SQLite + canlı WS, en-yeni-önce)
  const machineAlarms = useMemo<AlarmOut[]>(() => {
    const byId = new Map<number, AlarmOut>();
    for (const item of hydratedAlarms) {
      if (item.machine_id === selectedMachineId) {
        byId.set(item.id, item);
      }
    }
    for (const item of liveAlarms) {
      if (item.machine_id === selectedMachineId) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      const tDiff =
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
      if (!Number.isNaN(tDiff) && tDiff !== 0) {
        return tDiff;
      }
      return b.id - a.id;
    });
  }, [hydratedAlarms, liveAlarms, selectedMachineId]);

  // Aktif KPI verileri (canlı tahmin öncelikli, yoksa en güncel SQLite kaydı)
  const activeColor = livePrediction?.color ?? latestHydrated?.color;
  const activeStatus = livePrediction?.status ?? latestHydrated?.status;
  const activeHealth =
    livePrediction?.health_score ?? latestHydrated?.health_score ?? null;
  const activeRul =
    livePrediction?.predicted_rul ?? latestHydrated?.predicted_rul ?? null;
  const activeProb =
    livePrediction?.failure_probability ??
    latestHydrated?.failure_probability ??
    null;
  const activeFaultClass =
    livePrediction?.fault_class ?? latestHydrated?.fault_class ?? null;
  const activeCycle = livePrediction?.cycle ?? latestHydrated?.cycle ?? null;
  const activeLatency =
    livePrediction?.inference_ms ?? latestHydrated?.inference_ms ?? null;
  const activeTopShap =
    livePrediction?.top_shap ?? latestHydrated?.top_shap ?? [];
  const activeRecipe = livePrediction?.recipe ?? null;

  const statusStyle = getStatusBadgeStyle(activeColor);

  return (
    <div className="space-y-5">
      {/* 1. Üst Makine Seçici Barı */}
      <section
        aria-label="Makine Seçici"
        className="scada-panel flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2">
          {selectorMachines.map((item) => {
            const pred = machines[item.machine_id];
            const dotStyle = getStatusBadgeStyle(pred?.color);
            const active = item.machine_id === selectedMachineId;

            return (
              <button
                key={item.machine_id}
                type="button"
                onClick={() => onSelectMachine(item.machine_id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? "border-sky-400/70 bg-sky-500/15 text-sky-200 shadow-[0_0_16px_rgba(56,189,248,0.12)]"
                    : "border-slate-800 bg-[#0B1120]/80 text-slate-300 hover:border-slate-600 hover:text-slate-100"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${dotStyle.dot}`} />
                <span className="telemetry-num font-bold">
                  {item.machine_id}
                </span>
                {pred && (
                  <span
                    className={`telemetry-num rounded bg-black/30 px-1.5 py-0.5 text-[10px] ${dotStyle.text}`}
                  >
                    {pred.health_score.toFixed(0)}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleManualReload}
            disabled={hydrating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-sky-500/45 hover:bg-sky-500/15 hover:text-sky-200 disabled:opacity-50"
            title="SQLite telemetri ve alarm geçmişini yenile"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${hydrating ? "animate-spin" : ""}`}
            />
            <span>Geçmişi Yenile</span>
          </button>

          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab("whatif")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>What-If Testi</span>
            </button>
          )}
        </div>
      </section>

      {hydrateError && (
        <div
          role="alert"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          SQLite geçmiş verisi çekilirken uyarı oluştu: {hydrateError}
        </div>
      )}

      {/* 2. Seçili Makine Özet KPI Şeridi */}
      <section
        aria-label="Seçili Makine Özeti"
        className={`scada-panel p-4 sm:p-5 ${statusStyle.border}`}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-400">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="telemetry-num rounded bg-sky-500/15 px-2 py-0.5 text-xs font-bold text-sky-300 ring-1 ring-inset ring-sky-500/30">
                  {selectedMeta.machine_id}
                </span>
                <h2 className="text-base font-bold text-slate-100 sm:text-lg">
                  {selectedMeta.display_name}
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusStyle.badge}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${statusStyle.dot}`}
                  />
                  {formatHealthStatusLabel(activeStatus)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {selectedMeta.engine_label} · {selectedMeta.subtitle}
              </p>
            </div>
          </div>

          {/* 4 Canlı Metrik Kutusu */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-800 bg-[#0B1120]/80 px-3.5 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Sağlık Skoru
              </p>
              <p className={`telemetry-num mt-1 text-xl font-bold ${statusStyle.text}`}>
                {activeHealth !== null ? activeHealth.toFixed(1) : "—"}
                {activeHealth !== null && (
                  <span className="text-xs font-normal text-slate-500">
                    /100
                  </span>
                )}
              </p>
            </div>

            {routedEngine === "nasa_rul" ? (
              <div className="rounded-lg border border-slate-800 bg-[#0B1120]/80 px-3.5 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Kalan Ömür (RUL)
                </p>
                <p className="telemetry-num mt-1 text-xl font-bold text-emerald-300">
                  {activeRul !== null ? activeRul.toFixed(1) : "—"}
                  {activeRul !== null && (
                    <span className="text-xs font-normal text-slate-500">
                      {" "}
                      döngü
                    </span>
                  )}
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800 bg-[#0B1120]/80 px-3.5 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Arıza Riski / Sınıf
                </p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="telemetry-num text-xl font-bold text-slate-100">
                    {activeProb !== null
                      ? `%${(activeProb * 100).toFixed(1)}`
                      : "—"}
                  </span>
                  {activeFaultClass && (
                    <span
                      title={FAULT_CLASS_LABELS[activeFaultClass]}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        activeFaultClass === "Normal"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-red-500/20 text-red-300"
                      }`}
                    >
                      {activeFaultClass}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-800 bg-[#0B1120]/80 px-3.5 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Aktif Döngü
              </p>
              <p className="telemetry-num mt-1 flex items-center gap-1.5 text-xl font-bold text-slate-100">
                <Activity className="h-4 w-4 text-sky-400" />
                {activeCycle !== null ? `#${activeCycle}` : "—"}
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0B1120]/80 px-3.5 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Çıkarım Gecikmesi
              </p>
              <p className="telemetry-num mt-1 flex items-center gap-1.5 text-xl font-bold text-slate-100">
                <Clock className="h-4 w-4 text-slate-400" />
                {activeLatency !== null ? `${activeLatency.toFixed(1)} ms` : "—"}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Canlı Çoklu Sensör Zaman Serisi Grafikleri */}
      <SensorTrendCharts points={mergedPoints} routedEngine={routedEngine} />

      {/* 4. XAI (SHAP) ve Türkçe Otomatik Bakım Reçetesi Izgarası */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ShapBarChart
            contributors={activeTopShap}
            routedEngine={routedEngine}
          />
        </div>
        <div className="lg:col-span-5">
          <MaintenanceRecipeCard
            recipe={activeRecipe}
            status={activeStatus}
            faultClass={activeFaultClass}
          />
        </div>
      </div>

      {/* 5. Makine Alarm Geçmişi Tablosu (SQLite + Canlı WS) */}
      <section aria-label="Makine Alarm Geçmişi" className="scada-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              {selectedMeta.machine_id} — Kalıcı Alarm Geçmişi
            </h3>
          </div>
          <span className="telemetry-num rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
            {machineAlarms.length} kayıt
          </span>
        </div>

        {machineAlarms.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <AlertTriangle className="h-6 w-6 text-slate-600" />
            <p className="text-xs font-medium text-slate-400">
              {selectedMeta.machine_id} için kayıtlı Sarı veya Kırmızı alarm
              bulunmuyor.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B1120]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Zaman</th>
                  <th className="px-4 py-3">Döngü</th>
                  <th className="px-4 py-3">Önem</th>
                  <th className="px-4 py-3">Durum Geçişi</th>
                  <th className="px-4 py-3">Sağlık</th>
                  <th className="px-4 py-3">Arıza Sınıfı</th>
                  <th className="px-4 py-3">Kök Sensör</th>
                  <th className="px-4 py-3">Bakım Reçetesi Başlığı</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {machineAlarms.map((alarm) => {
                  const sevStyle = getSeverityStyle(alarm.severity);
                  const transition = alarm.previous_status
                    ? `${alarm.previous_status} → ${alarm.status}`
                    : alarm.status;

                  return (
                    <tr
                      key={alarm.id}
                      className="transition-colors hover:bg-slate-800/35"
                    >
                      <td className="telemetry-num whitespace-nowrap px-4 py-2.5 text-slate-300">
                        {formatAlarmTime(alarm.timestamp)}
                      </td>
                      <td className="telemetry-num whitespace-nowrap px-4 py-2.5 font-semibold text-slate-200">
                        #{alarm.cycle}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold ${sevStyle.badge}`}
                        >
                          {sevStyle.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-200">
                        {transition}
                      </td>
                      <td className="telemetry-num whitespace-nowrap px-4 py-2.5 font-bold text-slate-100">
                        {alarm.health_score.toFixed(1)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        {alarm.fault_class ? (
                          <span
                            title={FAULT_CLASS_LABELS[alarm.fault_class]}
                            className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold ${
                              alarm.fault_class === "Normal"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-red-500/20 text-red-300"
                            }`}
                          >
                            {alarm.fault_class}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td
                        className="telemetry-num max-w-[180px] truncate px-4 py-2.5 text-sky-300"
                        title={`${alarm.root_cause_sensor} — ${getSensorLabel(alarm.root_cause_sensor)}`}
                      >
                        {alarm.root_cause_sensor}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2.5 text-slate-300">
                        {alarm.recipe_title}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
