import { RefreshCw, WifiOff } from "lucide-react";
import { useCallback, useState } from "react";
import { FleetOverviewTab } from "./components/FleetOverviewTab";
import { MachineDetailTab } from "./components/MachineDetailTab";
import { ModelLabTab } from "./components/ModelLabTab";
import { TopNav } from "./components/TopNav";
import { WhatIfCostTab } from "./components/WhatIfCostTab";
import type { TabId } from "./constants/machines";
import { useLiveFleet } from "./hooks/useLiveFleet";
import { API_BASE_URL, WS_LIVE_URL } from "./services/api";

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("fleet");
  const [selectedMachineId, setSelectedMachineId] = useState<string>("MCH-001");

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
    sendSimulatorControl,
    refreshHealth,
  } = useLiveFleet();

  const handleSelectMachineFromFleet = useCallback((machineId: string) => {
    setSelectedMachineId(machineId);
    setActiveTab("detail");
  }, []);

  const criticalAlarmCount = alarms.filter(
    (alarm) => alarm.severity === "critical"
  ).length;

  return (
    <div className="min-h-screen bg-[#0B1120] text-[#F1F5F9]">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        wsStatus={wsStatus}
        backendHealth={backendHealth}
        alarmCount={alarms.length}
        criticalAlarmCount={criticalAlarmCount}
      />

      <main className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6">
        {/* Backend / WebSocket Çevrimdışı Uyarısı (Sıfır Sahte Veri Garantisi) */}
        {(wsStatus === "disconnected" || healthError) && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div>
                <p className="font-semibold text-red-100">
                  Backend SCADA sunucusuna bağlantı kurulamadı
                </p>
                <p className="mt-0.5 text-xs text-red-200/85">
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-100 transition-colors hover:bg-red-500/30"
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
            selectedMachineId={selectedMachineId}
            onControl={sendSimulatorControl}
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
