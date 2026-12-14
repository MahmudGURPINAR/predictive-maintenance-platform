import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Cpu,
  Gauge,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { MACHINE_CATALOG } from "../constants/machines";
import type { WsConnectionStatus } from "../hooks/useLiveFleet";
import type {
  PredictionResult,
  SimulatorControlRequest,
  SimulatorSpeed,
  SimulatorStatusResponse,
} from "../types/api";

interface SimulatorControlBarProps {
  simulatorStatus: SimulatorStatusResponse | null;
  machines: Record<string, PredictionResult>;
  wsStatus: WsConnectionStatus;
  controlLoading: boolean;
  controlError: string | null;
  onControl: (
    payload: SimulatorControlRequest
  ) => Promise<SimulatorStatusResponse | null>;
}

const SPEED_OPTIONS: readonly SimulatorSpeed[] = [1, 5, 10];
const CATALOG_IDS = new Set(MACHINE_CATALOG.map((m) => m.machine_id));

export function SimulatorControlBar({
  simulatorStatus,
  machines,
  wsStatus,
  controlLoading,
  controlError,
  onControl,
}: SimulatorControlBarProps) {
  const [selectedSpeed, setSelectedSpeed] = useState<SimulatorSpeed>(
    simulatorStatus?.speed ?? 1
  );

  useEffect(() => {
    if (simulatorStatus?.speed) {
      setSelectedSpeed(simulatorStatus.speed);
    }
  }, [simulatorStatus?.speed]);

  const isConnected = wsStatus === "connected";
  const simState = simulatorStatus?.state ?? "idle";
  const isRunning = simState === "running";

  const kpis = useMemo(() => {
    const entries = Object.values(machines);
    let catalogOnline = 0;
    let externalIot = 0;
    let healthSum = 0;
    let warningCount = 0;
    let criticalCount = 0;

    for (const pred of entries) {
      if (CATALOG_IDS.has(pred.machine_id)) {
        catalogOnline += 1;
      } else {
        externalIot += 1;
      }
      healthSum += pred.health_score;
      if (pred.status === "BAKIM PLANLA") {
        warningCount += 1;
      } else if (pred.status === "ACİL MÜDAHALE") {
        criticalCount += 1;
      }
    }

    const avgHealth =
      entries.length > 0 ? (healthSum / entries.length).toFixed(1) : null;

    return {
      catalogOnline,
      externalIot,
      totalOnline: entries.length,
      avgHealth,
      warningCount,
      criticalCount,
    };
  }, [machines]);

  const stateBadge =
    simState === "running"
      ? {
          label: "ÇALIŞIYOR",
          classes:
            "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40",
          dot: "bg-emerald-400 animate-pulse",
        }
      : simState === "paused"
        ? {
            label: "DURAKLATILDI",
            classes:
              "bg-amber-500/15 text-amber-300 border border-amber-500/40",
            dot: "bg-amber-400",
          }
        : {
            label: "BEKLEMEDE",
            classes:
              "bg-slate-700/50 text-slate-300 border border-slate-600/60",
            dot: "bg-slate-400",
          };

  const handleSpeedClick = (speed: SimulatorSpeed) => {
    setSelectedSpeed(speed);
    if (isRunning && isConnected && !controlLoading) {
      void onControl({ action: "start", speed });
    }
  };

  const handleStart = () => {
    if (!isConnected || controlLoading) {
      return;
    }
    void onControl({ action: "start", speed: selectedSpeed });
  };

  const handlePause = () => {
    if (!isConnected || controlLoading || !isRunning) {
      return;
    }
    void onControl({ action: "pause" });
  };

  const handleReset = () => {
    if (!isConnected || controlLoading) {
      return;
    }
    void onControl({ action: "reset" });
  };

  return (
    <section
      aria-label="Simülatör Kontrol ve Filo Özeti"
      className="scada-panel space-y-4 p-4 sm:p-5"
    >
      {/* Üst Satır: Simülatör Kontrol Düğmeleri, Hız Seçici ve Canlı Durum */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Başlat / Duraklat / Sıfırla */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B1120] p-1">
            <button
              type="button"
              onClick={handleStart}
              disabled={controlLoading || !isConnected || isRunning}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-inset ring-emerald-500/40 transition-colors hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-45"
              title="Canlı telemetri akışını seçili hızda başlat"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Başlat</span>
            </button>

            <button
              type="button"
              onClick={handlePause}
              disabled={controlLoading || !isConnected || !isRunning}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-inset ring-amber-500/40 transition-colors hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-45"
              title="Canlı akışı duraklat"
            >
              <Pause className="h-3.5 w-3.5" />
              <span>Duraklat</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={controlLoading || !isConnected}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 ring-1 ring-inset ring-slate-700 transition-colors hover:bg-rose-500/20 hover:text-rose-200 hover:ring-rose-500/40 disabled:cursor-not-allowed disabled:opacity-45"
              title="Simülatörü, canlı filo tamponlarını ve SQLite alarmlarını sıfırla"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Sıfırla</span>
            </button>
          </div>

          {/* Hız Seçici: 1x / 5x / 10x */}
          <div
            role="group"
            aria-label="Simülasyon Akış Hızı"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B1120] p-1"
          >
            <span className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Hız
            </span>
            {SPEED_OPTIONS.map((speed) => {
              const active = selectedSpeed === speed;
              return (
                <button
                  key={speed}
                  type="button"
                  onClick={() => handleSpeedClick(speed)}
                  disabled={controlLoading && isRunning}
                  className={`telemetry-num rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                    active
                      ? "bg-sky-500/25 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                      : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  }`}
                >
                  {speed}x
                </button>
              );
            })}
          </div>
        </div>

        {/* Sağ: Canlı Simülatör Durum Rozeti & Backend Mesajı */}
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold tracking-wider ${stateBadge.classes}`}
          >
            <span className={`h-2 w-2 rounded-full ${stateBadge.dot}`} />
            {stateBadge.label}
          </span>
          <span className="max-w-md truncate text-xs text-slate-400">
            {simulatorStatus?.message ?? "Backend simülatör durumu bekleniyor."}
          </span>
        </div>
      </div>

      {/* Hata Şeridi */}
      {controlError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-500/45 bg-red-500/15 px-3 py-2 text-xs text-red-200"
        >
          <AlertOctagon className="h-4 w-4 shrink-0 text-red-400" />
          <span>{controlError}</span>
        </div>
      )}

      {/* Alt Satır: 4 Canlı Filo KPI Kutusu */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* 1. Aktif Makine */}
        <div className="rounded-lg border border-slate-800/90 bg-[#0B1120]/80 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Aktif Makine</span>
            <Cpu className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
            <span className="telemetry-num text-xl font-bold text-slate-100">
              {kpis.catalogOnline} / {MACHINE_CATALOG.length}
            </span>
            {kpis.externalIot > 0 && (
              <span className="telemetry-num rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300 ring-1 ring-inset ring-sky-500/35">
                +{kpis.externalIot} IoT
              </span>
            )}
          </div>
        </div>

        {/* 2. Filo Ortalama Sağlık */}
        <div className="rounded-lg border border-slate-800/90 bg-[#0B1120]/80 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Filo Ort. Sağlık</span>
            <Gauge className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="telemetry-num text-xl font-bold text-slate-100">
              {kpis.avgHealth ?? "—"}
            </span>
            {kpis.avgHealth !== null && (
              <span className="telemetry-num text-xs text-slate-400">/ 100</span>
            )}
          </div>
        </div>

        {/* 3. Bakım Planla (Sarı) */}
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-amber-300/90">
            <span>Bakım Planla</span>
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="telemetry-num text-xl font-bold text-amber-300">
              {kpis.warningCount}
            </span>
            <span className="text-xs text-amber-200/70">makine</span>
          </div>
        </div>

        {/* 4. Acil Müdahale (Kırmızı) */}
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-red-300/90">
            <span>Acil Müdahale</span>
            <Activity className="h-3.5 w-3.5 text-red-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="telemetry-num text-xl font-bold text-red-300">
              {kpis.criticalCount}
            </span>
            <span className="text-xs text-red-200/70">makine</span>
          </div>
        </div>
      </div>
    </section>
  );
}
