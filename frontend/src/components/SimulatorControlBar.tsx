import {
  AlertOctagon,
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

  const stateMeta =
    simState === "running"
      ? {
          label: "Çalışıyor",
          dot: "bg-[var(--status-healthy)]",
          text: "text-[var(--status-healthy)]",
        }
      : simState === "paused"
        ? {
            label: "Duraklatıldı",
            dot: "bg-[var(--status-warning)]",
            text: "text-[var(--status-warning)]",
          }
        : {
            label: "Boşta",
            dot: "bg-[var(--text-secondary)]",
            text: "text-[var(--text-secondary)]",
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
          <div className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1">
            <button
              type="button"
              onClick={handleStart}
              disabled={controlLoading || !isConnected || isRunning}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              title="Canlı telemetri akışını seçili hızda başlat"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Başlat</span>
            </button>

            <button
              type="button"
              onClick={handlePause}
              disabled={controlLoading || !isConnected || !isRunning}
              className="scada-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
              title="Canlı akışı duraklat"
            >
              <Pause className="h-3.5 w-3.5" />
              <span>Duraklat</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={controlLoading || !isConnected}
              className="scada-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--status-critical)]"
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
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
          >
            <span className="px-2 text-[11px] font-medium text-[var(--text-secondary)]">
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
                  className={`telemetry-num rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                      : "border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {speed}x
                </button>
              );
            })}
          </div>
        </div>

        {/* Sağ: Canlı Simülatör Durumu & Backend Mesajı */}
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium">
            <span className={`h-2 w-2 rounded-full ${stateMeta.dot}`} />
            <span className={stateMeta.text}>{stateMeta.label}</span>
          </span>
          <span className="max-w-md truncate text-xs text-[var(--text-secondary)]">
            {simulatorStatus?.message ?? "Backend simülatör durumu bekleniyor."}
          </span>
        </div>
      </div>

      {/* Hata Şeridi */}
      {controlError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--status-critical)]"
        >
          <AlertOctagon className="h-4 w-4 shrink-0" />
          <span>{controlError}</span>
        </div>
      )}

      {/* Alt Satır: 4 Canlı Filo KPI Kutusu */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* 1. Aktif Makine */}
        <div className="scada-inset px-3.5 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Aktif Makine</span>
            <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
            <span className="telemetry-num text-xl font-semibold text-[var(--text-primary)]">
              {kpis.catalogOnline} / {MACHINE_CATALOG.length}
            </span>
            {kpis.externalIot > 0 && (
              <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                +{kpis.externalIot} IoT
              </span>
            )}
          </div>
        </div>

        {/* 2. Filo Ortalama Sağlık */}
        <div className="scada-inset px-3.5 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Filo Ort. Sağlık</span>
            <Gauge className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="telemetry-num text-xl font-semibold text-[var(--text-primary)]">
              {kpis.avgHealth ?? "—"}
            </span>
            {kpis.avgHealth !== null && (
              <span className="telemetry-num text-xs text-[var(--text-secondary)]">
                / 100
              </span>
            )}
          </div>
        </div>

        {/* 3. Bakım Planla */}
        <div className="scada-inset px-3.5 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--status-warning)]" />
              <span>Bakım Planla</span>
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span
              className={`telemetry-num text-xl font-semibold ${
                kpis.warningCount > 0
                  ? "text-[var(--status-warning)]"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {kpis.warningCount}
            </span>
            <span className="text-xs text-[var(--text-secondary)]">makine</span>
          </div>
        </div>

        {/* 4. Acil Müdahale */}
        <div className="scada-inset px-3.5 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--status-critical)]" />
              <span>Acil Müdahale</span>
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span
              className={`telemetry-num text-xl font-semibold ${
                kpis.criticalCount > 0
                  ? "text-[var(--status-critical)]"
                  : "text-[var(--text-primary)]"
              }`}
            >
              {kpis.criticalCount}
            </span>
            <span className="text-xs text-[var(--text-secondary)]">makine</span>
          </div>
        </div>
      </div>
    </section>
  );
}
