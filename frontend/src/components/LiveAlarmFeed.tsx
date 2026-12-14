import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellOff,
  Filter,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FAULT_CLASS_LABELS,
  getSensorLabel,
  getSeverityStyle,
} from "../constants/machines";
import { fetchAlarms } from "../services/api";
import type { AlarmOut, AlarmSeverity } from "../types/api";

interface LiveAlarmFeedProps {
  alarms: AlarmOut[];
  availableMachineIds: string[];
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
  onSelectMachine,
}: LiveAlarmFeedProps) {
  const [selectedSeverity, setSelectedSeverity] =
    useState<SeverityFilter>("all");
  const [selectedMachine, setSelectedMachine] = useState<string>("all");
  const [sqliteAlarms, setSqliteAlarms] = useState<AlarmOut[]>([]);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const prevLiveCountRef = useRef<number>(alarms.length);

  // Simülatör sıfırlandığında (canlı alarm listesi doluyken boşaldığında) manuel SQLite önbelleğini temizle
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

  return (
    <aside
      aria-label="Canlı Alarm Akışı"
      className="scada-panel flex flex-col overflow-hidden"
    >
      {/* Panel Başlığı */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-400">
            <Bell className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Canlı Alarm Akışı
            </h2>
            <p className="text-[11px] text-slate-400">
              WS + Kalıcı SQLite Geçmişi
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRefreshSqlite()}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors hover:border-sky-500/45 hover:bg-sky-500/15 hover:text-sky-200 disabled:cursor-not-allowed disabled:opacity-50"
          title="SQLite veritabanından geçmiş alarmları yenile"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>SQLite Yenile</span>
        </button>
      </div>

      {/* Filtre Çubuğu: Önem Derecesi + Makine Seçici */}
      <div className="space-y-2.5 border-b border-slate-800 bg-[#0B1120]/50 px-4 py-3">
        {/* Önem Derecesi Sekmeleri */}
        <div
          role="group"
          aria-label="Alarm Önem Derecesi Filtresi"
          className="grid grid-cols-3 gap-1.5"
        >
          <button
            type="button"
            onClick={() => setSelectedSeverity("all")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
              selectedSeverity === "all"
                ? "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            }`}
          >
            <span>Tümü</span>
            <span className="telemetry-num rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
              {counts.all}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSeverity("critical")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
              selectedSeverity === "critical"
                ? "bg-red-500/20 text-red-200 ring-1 ring-inset ring-red-500/50"
                : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-red-300"
            }`}
          >
            <span>Kritik</span>
            <span className="telemetry-num rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
              {counts.critical}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSeverity("warning")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
              selectedSeverity === "warning"
                ? "bg-amber-500/20 text-amber-200 ring-1 ring-inset ring-amber-500/50"
                : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
            }`}
          >
            <span>Uyarı</span>
            <span className="telemetry-num rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
              {counts.warning}
            </span>
          </button>
        </div>

        {/* Makine Filtresi */}
        <div className="flex items-center gap-2">
          <Filter className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <label htmlFor="alarm-machine-filter" className="sr-only">
            Makineye göre alarm filtrele
          </label>
          <select
            id="alarm-machine-filter"
            value={selectedMachine}
            onChange={(e) => setSelectedMachine(e.target.value)}
            className="w-full rounded-md border border-slate-700/90 bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
          >
            <option value="all">Tüm Makineler</option>
            {availableMachineIds.map((machineId) => (
              <option key={machineId} value={machineId}>
                {machineId}
              </option>
            ))}
          </select>
        </div>

        {refreshError && (
          <div
            role="alert"
            className="rounded-md border border-red-500/40 bg-red-500/15 px-2.5 py-1.5 text-[11px] text-red-200"
          >
            {refreshError}
          </div>
        )}
      </div>

      {/* Alarm Kart Listesi (Sabit Max Yükseklik + Kaydırma) */}
      <div className="max-h-[680px] space-y-2.5 overflow-y-auto p-3.5">
        {filteredAlarms.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-800 bg-[#0B1120]/50 px-4 py-12 text-center">
            <BellOff className="h-7 w-7 text-slate-600" />
            <p className="text-xs font-semibold text-slate-300">
              Eşleşen alarm kaydı yok
            </p>
            <p className="max-w-xs text-[11px] text-slate-500">
              Sarı (BAKIM PLANLA) veya Kırmızı (ACİL MÜDAHALE) durum geçişleri
              gerçekleştiğinde burada anlık listelenir.
            </p>
          </div>
        ) : (
          filteredAlarms.map((alarm) => {
            const sevStyle = getSeverityStyle(alarm.severity);
            const transitionText = alarm.previous_status
              ? `${alarm.previous_status} → ${alarm.status}`
              : alarm.status;

            return (
              <button
                key={alarm.id}
                type="button"
                onClick={() => onSelectMachine(alarm.machine_id)}
                className={`group flex w-full flex-col gap-2 rounded-lg border border-slate-800/90 border-l-4 ${sevStyle.border} bg-[#162032]/90 p-3 text-left transition-colors hover:border-slate-600 hover:bg-[#1B2840]`}
              >
                {/* Üst Satır: Makine, Önem Rozeti ve Saat */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="telemetry-num rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-bold text-sky-300">
                      {alarm.machine_id}
                    </span>
                    <span
                      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${sevStyle.badge}`}
                    >
                      {sevStyle.label}
                    </span>
                    {alarm.fault_class && alarm.fault_class !== "Normal" && (
                      <span
                        title={FAULT_CLASS_LABELS[alarm.fault_class]}
                        className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold text-red-300 ring-1 ring-inset ring-red-500/35"
                      >
                        {alarm.fault_class}
                      </span>
                    )}
                  </div>
                  <span className="telemetry-num text-[11px] text-slate-400">
                    {formatLocalTime(alarm.timestamp)}
                  </span>
                </div>

                {/* Durum Geçişi & Metrik Özeti */}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                    <AlertTriangle
                      className={`h-3 w-3 shrink-0 ${
                        alarm.severity === "critical"
                          ? "text-red-400"
                          : "text-amber-400"
                      }`}
                    />
                    <span>{transitionText}</span>
                  </span>
                  <span className="telemetry-num text-slate-300">
                    Döngü #{alarm.cycle} · Sağlık:{" "}
                    <strong>{alarm.health_score.toFixed(1)}</strong>
                  </span>
                </div>

                {/* Kök Sensör & Bakım Reçetesi */}
                <div className="space-y-1 border-t border-slate-800/80 pt-2 text-[11px]">
                  <div className="flex items-start justify-between gap-2">
                    <span className="shrink-0 text-slate-400">Kök Sensör:</span>
                    <span
                      className="truncate text-right font-medium text-slate-200"
                      title={`${alarm.root_cause_sensor} — ${getSensorLabel(alarm.root_cause_sensor)}`}
                    >
                      {alarm.root_cause_sensor}
                    </span>
                  </div>
                  <div className="flex items-start gap-1.5 text-slate-300">
                    <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-sky-400" />
                    <span className="line-clamp-2 leading-snug">
                      Reçete: {alarm.recipe_title}
                    </span>
                  </div>
                </div>

                {/* Detaya Git İpucu */}
                <div className="flex items-center justify-end gap-1 text-[10px] font-semibold text-sky-400 opacity-80 transition-opacity group-hover:opacity-100">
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
