import {
  Activity,
  AlertTriangle,
  Bell,
  Cpu,
  FlaskConical,
  LayoutGrid,
  Radio,
  Server,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";
import type { ComponentType } from "react";
import type { TabId } from "../constants/machines";
import type { WsConnectionStatus } from "../hooks/useLiveFleet";
import type { HealthCheckResponse } from "../types/api";

interface TopNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  wsStatus: WsConnectionStatus;
  backendHealth: HealthCheckResponse | null;
  alarmCount: number;
  criticalAlarmCount: number;
}

interface NavItem {
  id: TabId;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "fleet",
    label: "Canlı Filo İzleme",
    shortLabel: "Canlı Filo",
    icon: LayoutGrid,
  },
  {
    id: "detail",
    label: "Makine Detay & XAI",
    shortLabel: "Detay & XAI",
    icon: Activity,
  },
  {
    id: "whatif",
    label: "What-If & Maliyet/ROI",
    shortLabel: "What-If & ROI",
    icon: SlidersHorizontal,
  },
  {
    id: "models",
    label: "Model Laboratuvarı",
    shortLabel: "Model Lab",
    icon: FlaskConical,
  },
];

export function TopNav({
  activeTab,
  onSelectTab,
  wsStatus,
  backendHealth,
  alarmCount,
  criticalAlarmCount,
}: TopNavProps) {
  const wsBadge =
    wsStatus === "connected"
      ? {
          label: "CANLI BAĞLANTI",
          classes:
            "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40",
          dot: "bg-emerald-400 animate-pulse",
          Icon: Radio,
        }
      : wsStatus === "connecting"
        ? {
            label: "BAĞLANIYOR",
            classes:
              "bg-amber-500/15 text-amber-300 border border-amber-500/40",
            dot: "bg-amber-400 animate-pulse",
            Icon: Radio,
          }
        : {
            label: "BAĞLANTI KOPUK",
            classes: "bg-red-500/15 text-red-300 border border-red-500/45",
            dot: "bg-red-400",
            Icon: WifiOff,
          };

  const modelsReady = Boolean(backendHealth?.models_loaded);
  const WsIcon = wsBadge.Icon;

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-[#0B1120]/95 backdrop-blur-md">
      <div className="mx-auto max-w-[1600px] px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          {/* Sol: Endüstriyel SCADA Kimlik */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.12)]">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-base">
                Kestirimci Bakım &amp; XAI
              </h1>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                SCADA Komuta Merkezi
              </p>
            </div>
          </div>

          {/* Sağ: Canlı WS, Model Hazırlık ve Aktif Alarm Rozetleri */}
          <div className="flex flex-wrap items-center gap-2">
            {/* WebSocket Canlı Bağlantı Rozeti */}
            <div
              className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold tracking-wide ${wsBadge.classes}`}
              title="WebSocket /ws/live bağlantı durumu"
            >
              <span className={`h-2 w-2 rounded-full ${wsBadge.dot}`} />
              <WsIcon className="h-3.5 w-3.5" />
              <span>{wsBadge.label}</span>
            </div>

            {/* Backend & Model Hazır Rozeti */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                modelsReady
                  ? "border-sky-500/35 bg-sky-500/10 text-sky-300"
                  : "border-slate-700 bg-slate-800/70 text-slate-400"
              }`}
              title={
                modelsReady && backendHealth
                  ? `Motor A: ${backendHealth.nasa_model} | Motor B: ${backendHealth.ai4i_binary_model} + ${backendHealth.ai4i_multiclass_model}`
                  : "Backend API erişilebilir değil"
              }
            >
              <Server className="h-3.5 w-3.5" />
              <span>{modelsReady ? "LSTM + XGBoost" : "Çevrimdışı"}</span>
            </div>

            {/* Aktif Alarm Sayacı */}
            <button
              type="button"
              onClick={() => onSelectTab("fleet")}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                criticalAlarmCount > 0
                  ? "border-red-500/45 bg-red-500/15 text-red-300 hover:bg-red-500/25"
                  : alarmCount > 0
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                    : "border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800"
              }`}
              title="Kayıtlı canlı alarm sayısı"
            >
              {criticalAlarmCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              <span>Alarmlar</span>
              <span className="telemetry-num rounded bg-black/30 px-1.5 py-0.5 text-[11px]">
                {alarmCount}
              </span>
            </button>
          </div>
        </div>

        {/* Alt Sıra: 4 Ana SCADA Sekme Navigasyonu */}
        <nav
          aria-label="SCADA Ana Sekmeler"
          className="-mb-px flex items-center gap-1 overflow-x-auto pb-0"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`group inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
                  isActive
                    ? "border-sky-400 bg-sky-500/10 text-sky-300"
                    : "border-transparent text-slate-400 hover:border-slate-700 hover:bg-slate-800/40 hover:text-slate-200"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    isActive
                      ? "text-sky-400"
                      : "text-slate-500 group-hover:text-slate-300"
                  }`}
                />
                <span className="hidden sm:inline">{item.label}</span>
                <span className="sm:hidden">{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
