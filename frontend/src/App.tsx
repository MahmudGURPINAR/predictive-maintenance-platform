import { RefreshCw, WifiOff } from "lucide-react";
import { useCallback, useState } from "react";
import { FleetOverviewTab } from "./components/FleetOverviewTab";
import { MachineDetailTab } from "./components/MachineDetailTab";
import { ModelLabTab } from "./components/ModelLabTab";
import { TopNav, type ThemeMode } from "./components/TopNav";
import { WhatIfCostTab } from "./components/WhatIfCostTab";
import type { TabId } from "./constants/machines";
import { useLiveFleet } from "./hooks/useLiveFleet";
import { API_BASE_URL, WS_LIVE_URL } from "./services/api";

const THEME_STORAGE_KEY = "kestirim-scada-theme";

function readInitialTheme(): ThemeMode {
  if (typeof document === "undefined") {
    return "dark";
  }
  return document.documentElement.getAttribute("data-theme") === "light"
    ? "light"
    : "dark";
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("fleet");
  const [selectedMachineId, setSelectedMachineId] = useState<string>("MCH-001");
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);

  const {
    wsStatus,
    backendHealth,
    healthError,
    machines,
    machineHistory,
    alarms,
    simulatorStatus,
    controlLoading,
    controlError,
    clearAlarmsLoading,
    clearAlarmsError,
    alarmsClearedNonce,
    sendSimulatorControl,
    clearAllAlarms,
    refreshHealth,
  } = useLiveFleet();

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      if (next === "light") {
        document.documentElement.setAttribute("data-theme", "light");
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Depolama erişilemiyorsa yalnızca geçerli oturumda uygula
      }
      return next;
    });
  }, []);

  const handleSelectMachineFromFleet = useCallback((machineId: string) => {
    setSelectedMachineId(machineId);
    setActiveTab("detail");
  }, []);

  const criticalAlarmCount = alarms.filter(
    (alarm) => alarm.severity === "critical"
  ).length;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        wsStatus={wsStatus}
        backendHealth={backendHealth}
        alarmCount={alarms.length}
        criticalAlarmCount={criticalAlarmCount}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6">
        {/* Backend / WebSocket Çevrimdışı Uyarısı (Sıfır Sahte Veri Garantisi) */}
        {(wsStatus === "disconnected" || healthError) && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-surface)] px-4 py-3 text-[13px]"
          >
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-critical)]" />
              <div>
                <p className="font-semibold text-[var(--text-primary)]">
                  Backend SCADA sunucusuna bağlantı kurulamadı
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  REST (<span className="telemetry-num">{API_BASE_URL}</span>)
                  veya WebSocket (
                  <span className="telemetry-num">{WS_LIVE_URL}</span>) erişimi
                  bekleniyor. Sahte veri üretilmiyor; FastAPI sunucusu açıldığında
                  bağlantı otomatik olarak yeniden kurulacaktır.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshHealth()}
              className="scada-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Tekrar Dene</span>
            </button>
          </div>
        )}

        {/* Sekme 1: Canlı Filo İzleme & Gerçek Zamanlı Alarm Akışı */}
        {activeTab === "fleet" && (
          <FleetOverviewTab
            machines={machines}
            machineHistory={machineHistory}
            alarms={alarms}
            simulatorStatus={simulatorStatus}
            wsStatus={wsStatus}
            controlLoading={controlLoading}
            controlError={controlError}
            clearAlarmsLoading={clearAlarmsLoading}
            clearAlarmsError={clearAlarmsError}
            alarmsClearedNonce={alarmsClearedNonce}
            selectedMachineId={selectedMachineId}
            onControl={sendSimulatorControl}
            onClearAlarms={clearAllAlarms}
            onSelectMachine={handleSelectMachineFromFleet}
          />
        )}

        {/* Sekme 2: Makine Detay & XAI Deep Dive */}
        {activeTab === "detail" && (
          <MachineDetailTab
            selectedMachineId={selectedMachineId}
            onSelectMachine={setSelectedMachineId}
            machines={machines}
            machineHistory={machineHistory}
            liveAlarms={alarms}
            alarmsClearedNonce={alarmsClearedNonce}
            simulatorStatus={simulatorStatus}
            onNavigateTab={setActiveTab}
          />
        )}

        {/* Sekme 3: What-If & Maliyet/ROI Simülatörü */}
        {activeTab === "whatif" && (
          <WhatIfCostTab
            machines={machines}
            selectedMachineId={selectedMachineId}
          />
        )}

        {/* Sekme 4: Model Laboratuvarı */}
        {activeTab === "models" && <ModelLabTab />}
      </main>
    </div>
  );
}

export default App;
