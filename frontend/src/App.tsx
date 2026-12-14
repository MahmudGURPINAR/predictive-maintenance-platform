import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  LayoutGrid,
  RefreshCw,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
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

const TAB_SHELL_META: Record<
  TabId,
  {
    title: string;
    subtitle: string;
    nextStepLabel: string;
  }
> = {
  fleet: {
    title: "Canlı Filo İzleme",
    subtitle:
      "6 makinelik gerçek zamanlı filo kartları, simülatör hız/akış kontrol barı ve filtrelenebilir alarm akışı",
    nextStepLabel: "Adım 4-2 kapsamında tam bileşenle etkinleştirilecek",
  },
  detail: {
    title: "Makine Detay & XAI Deep Dive",
    subtitle:
      "Çoklu sensör canlı zaman serisi, anlık TreeExplainer SHAP kök neden grafiği ve Türkçe bakım reçetesi",
    nextStepLabel: "Adım 4-3 kapsamında tam bileşenle etkinleştirilecek",
  },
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
    lastEventAt,
    refreshHealth,
  } = useLiveFleet();

  const liveMachineCount = Object.keys(machines).length;
  const criticalAlarmCount = alarms.filter(
    (alarm) => alarm.severity === "critical"
  ).length;
  const selectedMeta = MACHINE_MAP[selectedMachineId] ?? MACHINE_CATALOG[0];
  const selectedPrediction = machines[selectedMeta.machine_id];
  const selectedHistoryCount =
    machineHistory[selectedMeta.machine_id]?.length ?? 0;

  const activeMeta = TAB_SHELL_META[activeTab];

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

        {/* Canlı Bağlantı & Sözleşme Doğrulama Özet Şeridi */}
        <section
          aria-label="SCADA Sistem Özeti"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="scada-panel p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              WebSocket Akışı (/ws/live)
            </p>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-base font-semibold text-slate-100">
                {wsStatus === "connected"
                  ? "Bağlı"
                  : wsStatus === "connecting"
                    ? "Bağlanıyor..."
                    : "Kopuk"}
              </span>
              {wsStatus === "connected" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <AlertCircle className="h-5 w-5 text-amber-400" />
              )}
            </div>
            <p className="telemetry-num mt-1 truncate text-[11px] text-slate-400">
              {lastEventAt ? `Son olay: ${lastEventAt}` : WS_LIVE_URL}
            </p>
          </div>

          <div className="scada-panel p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Simülatör Durumu
            </p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-base font-semibold uppercase text-sky-300">
                {simulatorStatus?.state ?? "—"}
              </span>
              <span className="telemetry-num text-xs text-slate-400">
                {simulatorStatus ? `${simulatorStatus.speed}x` : "Bağlantı yok"}
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-400">
              {simulatorStatus?.message ?? "Backend durum yanıtı bekleniyor."}
            </p>
          </div>

          <div className="scada-panel p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Canlı Telemetri Alan Makine
            </p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="telemetry-num text-2xl font-bold text-slate-100">
                {liveMachineCount}
              </span>
              <span className="telemetry-num text-xs text-slate-400">
                / {MACHINE_CATALOG.length} makine
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Seçili: <span className="text-slate-200">{selectedMeta.machine_id}</span>{" "}
              (Tampon: <span className="telemetry-num">{selectedHistoryCount}/60</span>)
            </p>
          </div>

          <div className="scada-panel p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Kayıtlı Canlı Alarmlar
            </p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="telemetry-num text-2xl font-bold text-slate-100">
                {alarms.length}
              </span>
              <span className="text-xs text-red-300">
                ({criticalAlarmCount} kritik)
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Motorlar:{" "}
              {backendHealth
                ? `${backendHealth.nasa_model} / ${backendHealth.ai4i_binary_model}`
                : "Backend bekleniyor"}
            </p>
          </div>
        </section>

        {/* Aktif Sekme Kabuğu (Adım 4-1 İskelet — Gerçek Canlı Veri Bağlı) */}
        <section className="scada-panel scada-grid-bg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
                {activeTab === "fleet" && <LayoutGrid className="h-5 w-5" />}
                {activeTab === "detail" && <Activity className="h-5 w-5" />}
                {activeTab === "whatif" && (
                  <SlidersHorizontal className="h-5 w-5" />
                )}
                {activeTab === "models" && <FlaskConical className="h-5 w-5" />}
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {activeMeta.title}
                </h2>
                <p className="mt-0.5 text-sm text-slate-400">
                  {activeMeta.subtitle}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
              {activeMeta.nextStepLabel}
            </span>
          </div>

          {/* 6 Makine Kataloğu & Gerçek Zamanlı Durum Önizlemesi */}
          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {MACHINE_CATALOG.map((machine) => {
              const live = machines[machine.machine_id];
              const style = getStatusBadgeStyle(live?.color);
              const isSelected = selectedMeta.machine_id === machine.machine_id;

              return (
                <button
                  key={machine.machine_id}
                  type="button"
                  onClick={() => setSelectedMachineId(machine.machine_id)}
                  className={`scada-card flex flex-col gap-2 p-4 text-left transition-colors ${
                    isSelected
                      ? "ring-2 ring-sky-400/70"
                      : "hover:border-slate-600"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="telemetry-num text-xs font-semibold text-sky-400">
                        {machine.machine_id}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-100">
                        {machine.display_name}
                      </h3>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${style.badge}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                      {formatHealthStatusLabel(live?.status)}
                    </span>
                  </div>

                  <p className="text-xs text-slate-400">{machine.engine_label}</p>

                  <div className="mt-1 flex items-center justify-between border-t border-slate-800/80 pt-2 text-xs">
                    <span className="text-slate-400">Sağlık Skoru</span>
                    <span className={`telemetry-num font-bold ${style.text}`}>
                      {live ? `${live.health_score.toFixed(1)} / 100` : "—"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedPrediction && (
            <div className="mt-4 rounded-lg border border-slate-800 bg-[#0B1120]/80 px-4 py-3 text-xs text-slate-300">
              <span className="font-semibold text-sky-300">
                {selectedPrediction.machine_id}
              </span>{" "}
              canlı son kayıt — Döngü{" "}
              <span className="telemetry-num font-semibold text-slate-100">
                #{selectedPrediction.cycle}
              </span>
              , Sağlık{" "}
              <span className="telemetry-num font-semibold text-slate-100">
                {selectedPrediction.health_score.toFixed(1)}
              </span>
              , Reçete:{" "}
              <span className="text-slate-100">
                {selectedPrediction.recipe.title}
              </span>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
