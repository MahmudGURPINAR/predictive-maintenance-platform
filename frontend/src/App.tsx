import {
  FlaskConical,
  RefreshCw,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";
import { useCallback, useState } from "react";
import { FleetOverviewTab } from "./components/FleetOverviewTab";
import { MachineDetailTab } from "./components/MachineDetailTab";
import { TopNav } from "./components/TopNav";
import {
  MACHINE_CATALOG,
  MACHINE_MAP,
  type TabId,
  formatHealthStatusLabel,
  getStatusBadgeStyle,
} from "./constants/machines";
import { useLiveFleet } from "./hooks/useLiveFleet";
import { API_BASE_URL, WS_LIVE_URL } from "./services/api";

const PLACEHOLDER_TAB_META: Record<
  Exclude<TabId, "fleet" | "detail">,
  {
    title: string;
    subtitle: string;
    nextStepLabel: string;
  }
> = {
  whatif: {
    title: "What-If & Maliyet/ROI Simülatörü",
    subtitle:
      "İnteraktif sensör sürgüleri (/api/v1/what-if) ve dinamik FN/FP eşik optimizasyonu (/api/v1/cost-simulation)",
    nextStepLabel: "Adım 4-4 kapsamında tam bileşenle etkinleştirilecek",
  },
  models: {
    title: "Model Laboratuvarı",
    subtitle:
      "4 RUL model kıyası (RF, XGBoost, LightGBM, PyTorch LSTM), arıza sınıflandırıcıları ve karmaşıklık matrisleri",
    nextStepLabel: "Adım 4-5 kapsamında tam bileşenle etkinleştirilecek",
  },
};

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
  const selectedMeta = MACHINE_MAP[selectedMachineId] ?? {
    machine_id: selectedMachineId,
    display_name: `Harici IoT Cihazı (${selectedMachineId})`,
    subtitle: "Harici Telemetri Akışı",
    source_type: machines[selectedMachineId]?.routed_engine ?? "ai4i_fault",
    engine_label: "Harici IoT / ESP32",
    profile_hint: "Sağlıklı" as const,
    key_sensors: [],
  };
  const selectedPrediction = machines[selectedMeta.machine_id];
  const selectedHistoryCount =
    machineHistory[selectedMeta.machine_id]?.length ?? 0;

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

        {/* Sekme 3–4 Kabuk Yer Tutucuları (Adım 4-4..4-5'te değiştirilecek) */}
        {(activeTab === "whatif" || activeTab === "models") && (
          <section className="scada-panel scada-grid-bg p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
                  {activeTab === "whatif" && (
                    <SlidersHorizontal className="h-5 w-5" />
                  )}
                  {activeTab === "models" && (
                    <FlaskConical className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    {PLACEHOLDER_TAB_META[activeTab].title}
                  </h2>
                  <p className="mt-0.5 text-sm text-slate-400">
                    {PLACEHOLDER_TAB_META[activeTab].subtitle}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
                {PLACEHOLDER_TAB_META[activeTab].nextStepLabel}
              </span>
            </div>

            <div className="mt-5 rounded-lg border border-slate-800 bg-[#0B1120]/80 p-4 text-xs text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-slate-400">Seçili Makine: </span>
                  <span className="telemetry-num font-bold text-sky-300">
                    {selectedMeta.machine_id}
                  </span>{" "}
                  —{" "}
                  <span className="text-slate-100">
                    {selectedMeta.display_name}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${getStatusBadgeStyle(selectedPrediction?.color).badge}`}
                >
                  {formatHealthStatusLabel(selectedPrediction?.status)}
                </span>
              </div>
              <p className="mt-2 text-slate-400">
                Canlı tampon:{" "}
                <span className="telemetry-num font-semibold text-slate-200">
                  {selectedHistoryCount} / 60
                </span>{" "}
                döngü · Toplam canlı makine:{" "}
                <span className="telemetry-num font-semibold text-slate-200">
                  {Object.keys(machines).length} / {MACHINE_CATALOG.length}
                </span>
                {selectedPrediction && (
                  <>
                    {" "}
                    · Son döngü{" "}
                    <span className="telemetry-num font-semibold text-slate-200">
                      #{selectedPrediction.cycle}
                    </span>{" "}
                    · Sağlık{" "}
                    <span className="telemetry-num font-semibold text-slate-200">
                      {selectedPrediction.health_score.toFixed(1)}
                    </span>
                  </>
                )}
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
