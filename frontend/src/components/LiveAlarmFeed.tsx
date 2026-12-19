import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellOff,
  Download,
  Filter,
  RefreshCw,
  Trash2,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FAULT_CLASS_LABELS,
  formatAlarmTransition,
  getSensorLabel,
  getSeverityStyle,
} from "../constants/machines";
import { fetchAlarms } from "../services/api";
import type {
  AlarmOut,
  AlarmSeverity,
  ClearAlarmsResponse,
} from "../types/api";
import { exportAlarmsCsv } from "../utils/csvExport";

interface LiveAlarmFeedProps {
  alarms: AlarmOut[];
  availableMachineIds: string[];
  clearAlarmsLoading: boolean;
  clearAlarmsError: string | null;
  alarmsClearedNonce: number;
  onClearAlarms: () => Promise<ClearAlarmsResponse | null>;
  onSelectMachine: (machineId: string) => void;
}

type SeverityFilter = "all" | AlarmSeverity;

function formatLocalTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return date.toLocaleTimeString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function LiveAlarmFeed({
  alarms,
  availableMachineIds,
  clearAlarmsLoading,
  clearAlarmsError,
  alarmsClearedNonce,
  onClearAlarms,
  onSelectMachine,
}: LiveAlarmFeedProps) {
  const [selectedSeverity, setSelectedSeverity] =
    useState<SeverityFilter>("all");
  const [selectedMachine, setSelectedMachine] = useState<string>("all");
  const [sqliteAlarms, setSqliteAlarms] = useState<AlarmOut[]>([]);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState<boolean>(false);
  const prevLiveCountRef = useRef<number>(alarms.length);

  // Alarmlar temizlendiğinde veya simülatör sıfırlandığında manuel SQLite önbelleğini sıfırla
  useEffect(() => {
    setSqliteAlarms([]);
    setConfirmingClear(false);
  }, [alarmsClearedNonce]);

  useEffect(() => {
    if (prevLiveCountRef.current > 0 && alarms.length === 0) {
      setSqliteAlarms([]);
    }
    prevLiveCountRef.current = alarms.length;
  }, [alarms.length]);

  // Seçili makine artık listede yoksa filtreyi "all" yap
  useEffect(() => {
    if (
      selectedMachine !== "all" &&
      !availableMachineIds.includes(selectedMachine)
    ) {
      setSelectedMachine("all");
    }
  }, [availableMachineIds, selectedMachine]);

  const mergedAlarms = useMemo(() => {
    const byId = new Map<number, AlarmOut>();
    for (const item of sqliteAlarms) {
      byId.set(item.id, item);
    }
    for (const item of alarms) {
      byId.set(item.id, item);
    }
    return Array.from(byId.values()).sort((a, b) => {
      const timeDiff =
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
      if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
        return timeDiff;
      }
      return b.id - a.id;
    });
  }, [alarms, sqliteAlarms]);

  const machineScopedAlarms = useMemo(() => {
    if (selectedMachine === "all") {
      return mergedAlarms;
    }
    return mergedAlarms.filter((item) => item.machine_id === selectedMachine);
  }, [mergedAlarms, selectedMachine]);

  const counts = useMemo(() => {
    let critical = 0;
    let warning = 0;
    for (const item of machineScopedAlarms) {
      if (item.severity === "critical") {
        critical += 1;
      } else {
        warning += 1;
      }
    }
    return {
      all: machineScopedAlarms.length,
      critical,
      warning,
    };
  }, [machineScopedAlarms]);

  const filteredAlarms = useMemo(() => {
    if (selectedSeverity === "all") {
      return machineScopedAlarms;
    }
    return machineScopedAlarms.filter(
      (item) => item.severity === selectedSeverity
    );
  }, [machineScopedAlarms, selectedSeverity]);

  const handleRefreshSqlite = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetchAlarms({
        machine_id: selectedMachine === "all" ? undefined : selectedMachine,
        severity: selectedSeverity === "all" ? undefined : selectedSeverity,
        limit: 100,
      });
      setSqliteAlarms(response.items);
    } catch (err) {
      setRefreshError(
        err instanceof Error
          ? err.message
          : "SQLite alarm geçmişi yüklenemedi."
      );
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportCsv = () => {
    if (filteredAlarms.length === 0) {
      return;
    }
    exportAlarmsCsv(
      filteredAlarms,
      selectedMachine === "all" ? undefined : selectedMachine
    );
  };

  const handleConfirmClear = async () => {
    const res = await onClearAlarms();
    if (res) {
      setSqliteAlarms([]);
      setConfirmingClear(false);
    }
  };

  return (
    <aside
      aria-label="Canlı Alarm Akışı"
      className="scada-panel flex flex-col overflow-hidden"
    >
      {/* Panel Başlığı */}
      <div className="space-y-2.5 border-b border-[var(--border-subtle)] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              <Bell className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Canlı Alarm Akışı
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                WS + Kalıcı SQLite Geçmişi
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredAlarms.length === 0}
              className="scada-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
              title="Filtreli alarmları UTF-8 CSV olarak indir"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRefreshSqlite()}
              disabled={refreshing}
              className="scada-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium"
              title="SQLite veritabanından geçmiş alarmları yenile"
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
              />
              <span>Yenile</span>
            </button>
          </div>
        </div>

        {/* Satır-içi 2 Adımlı Onaylı "Alarmları Temizle" Kontrolü (window.confirm YOK) */}
        <div className="flex items-center justify-between gap-2">
          {!confirmingClear ? (
            <button
              type="button"
              onClick={() => setConfirmingClear(true)}
              disabled={clearAlarmsLoading || mergedAlarms.length === 0}
              className="scada-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--status-critical)]"
              title="Tüm SQLite ve canlı alarmları temizle"
            >
              <Trash2 className="h-3 w-3" />
              <span>Alarmları Temizle</span>
            </button>
          ) : (
            <div
              role="group"
              aria-label="Alarmları temizleme onayı"
              className="flex w-full items-center justify-between gap-2 rounded-md border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px]"
            >
              <span className="font-medium text-[var(--status-critical)]">
                Emin misiniz?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleConfirmClear()}
                  disabled={clearAlarmsLoading}
                  className="rounded-md bg-[var(--status-critical)] px-2 py-0.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {clearAlarmsLoading ? "Siliniyor..." : "Onayla"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  disabled={clearAlarmsLoading}
                  className="scada-btn px-2 py-0.5 text-[11px] font-medium"
                >
                  İptal
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Filtre Çubuğu: Önem Derecesi + Makine Seçici */}
      <div className="space-y-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
        {/* Önem Derecesi Sekmeleri */}
        <div
          role="group"
          aria-label="Alarm Önem Derecesi Filtresi"
          className="grid grid-cols-3 gap-1.5"
        >
          <button
            type="button"
            onClick={() => setSelectedSeverity("all")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
              selectedSeverity === "all"
                ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>Tümü</span>
            <span className="telemetry-num text-[11px] text-[var(--text-secondary)]">
              {counts.all}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSeverity("critical")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
              selectedSeverity === "critical"
                ? "border-[var(--critical-border)] bg-[var(--bg-elevated)] text-[var(--status-critical)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--status-critical)]"
            }`}
          >
            <span>Kritik</span>
            <span className="telemetry-num text-[11px]">{counts.critical}</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSeverity("warning")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors ${
              selectedSeverity === "warning"
                ? "border-[var(--warning-border)] bg-[var(--bg-elevated)] text-[var(--status-warning)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--status-warning)]"
            }`}
          >
            <span>Uyarı</span>
            <span className="telemetry-num text-[11px]">{counts.warning}</span>
          </button>
        </div>

        {/* Makine Filtresi */}
        <div className="flex items-center gap-2">
          <Filter className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          <label htmlFor="alarm-machine-filter" className="sr-only">
            Makineye göre alarm filtrele
          </label>
          <select
            id="alarm-machine-filter"
            value={selectedMachine}
            onChange={(e) => setSelectedMachine(e.target.value)}
            className="scada-input w-full px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="all">Tüm Makineler</option>
            {availableMachineIds.map((machineId) => (
              <option key={machineId} value={machineId}>
                {machineId}
              </option>
            ))}
          </select>
        </div>

        {(refreshError || clearAlarmsError) && (
          <div
            role="alert"
            className="rounded-md border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--status-critical)]"
          >
            {clearAlarmsError ?? refreshError}
          </div>
        )}
      </div>

      {/* Alarm Kart Listesi */}
      <div className="max-h-[680px] space-y-2 overflow-y-auto p-3.5">
        {filteredAlarms.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-12 text-center">
            <BellOff className="h-6 w-6 text-[var(--text-secondary)]" />
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Eşleşen alarm kaydı yok
            </p>
            <p className="max-w-xs text-[11px] text-[var(--text-secondary)]">
              Sarı (BAKIM PLANLA) veya Kırmızı (ACİL MÜDAHALE) durum geçişleri
              gerçekleştiğinde burada anlık listelenir.
            </p>
          </div>
        ) : (
          filteredAlarms.map((alarm) => {
            const sevStyle = getSeverityStyle(alarm.severity);
            const transitionText = formatAlarmTransition(alarm);

            return (
              <button
                key={alarm.id}
                type="button"
                onClick={() => onSelectMachine(alarm.machine_id)}
                className={`group flex w-full flex-col gap-2 rounded-md border border-[var(--border-subtle)] border-l-2 ${sevStyle.border} bg-[var(--bg-elevated)] p-3 text-left transition-colors hover:border-[var(--border-strong)]`}
              >
                {/* Üst Satır: Makine, Önem ve Saat */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="telemetry-num text-[11px] font-semibold text-[var(--text-primary)]">
                      {alarm.machine_id}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${sevStyle.badge}`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${sevStyle.dot}`}
                      />
                      {sevStyle.label}
                    </span>
                    {alarm.fault_class && alarm.fault_class !== "Normal" && (
                      <span
                        title={FAULT_CLASS_LABELS[alarm.fault_class]}
                        className="telemetry-num rounded-md border border-[color-mix(in_srgb,var(--status-critical)_40%,var(--border-subtle))] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-critical)]"
                      >
                        {alarm.fault_class}
                      </span>
                    )}
                  </div>
                  <span className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                    {formatLocalTime(alarm.timestamp)}
                  </span>
                </div>

                {/* Durum Geçişi & Metrik Özeti */}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                    <AlertTriangle
                      className={`h-3 w-3 shrink-0 ${sevStyle.text}`}
                    />
                    <span>{transitionText}</span>
                  </span>
                  <span className="telemetry-num text-[var(--text-secondary)]">
                    Döngü #{alarm.cycle} · Sağlık:{" "}
                    <strong className="text-[var(--text-primary)]">
                      {alarm.health_score.toFixed(1)}
                    </strong>
                  </span>
                </div>

                {/* Kök Sensör & Bakım Reçetesi */}
                <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2 text-[11px]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="shrink-0 text-[var(--text-secondary)]">
                      Kök Sensör:
                    </span>
                    <span
                      className="telemetry-num truncate text-right font-medium text-[var(--text-primary)]"
                      title={`${alarm.root_cause_sensor} — ${getSensorLabel(alarm.root_cause_sensor)}`}
                    >
                      {alarm.root_cause_sensor}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-[var(--text-secondary)]">
                    <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)]" />
                    <span className="line-clamp-2 leading-snug">
                      Reçete: {alarm.recipe_title}
                    </span>
                  </div>
                </div>

                {/* Detaya Git İpucu */}
                <div className="flex items-center justify-end gap-1 text-[11px] font-medium text-[var(--accent)] opacity-80 transition-opacity group-hover:opacity-100">
                  <span>Makine Detayına Git</span>
                  <ArrowRight className="h-3 w-3" />
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
