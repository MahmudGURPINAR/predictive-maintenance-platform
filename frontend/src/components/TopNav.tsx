import {
  Activity,
  Bell,
  FlaskConical,
  LayoutGrid,
  Moon,
  Server,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import type { ComponentType } from "react";
import type { TabId } from "../constants/machines";
import type { WsConnectionStatus } from "../hooks/useLiveFleet";
import type { HealthCheckResponse } from "../types/api";

export type ThemeMode = "dark" | "light";

interface TopNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  wsStatus: WsConnectionStatus;
  backendHealth: HealthCheckResponse | null;
  alarmCount: number;
  criticalAlarmCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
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
  theme,
  onToggleTheme,
}: TopNavProps) {
  const wsMeta =
    wsStatus === "connected"
      ? {
          label: "Canlı",
          dotClass: "bg-[var(--status-healthy)]",
          textClass: "text-[var(--text-primary)]",
        }
      : wsStatus === "connecting"
        ? {
            label: "Bağlanıyor",
            dotClass: "bg-[var(--status-warning)]",
            textClass: "text-[var(--status-warning)]",
          }
        : {
            label: "Bağlantı Kopuk",
            dotClass: "bg-[var(--status-critical)]",
            textClass: "text-[var(--status-critical)]",
          };

  const modelsReady = Boolean(backendHealth?.models_loaded);

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          {/* Sol: Marka Bloğu (Birebir 28x28 SVG + Kestirim SCADA | XAI Komuta Merkezi) */}
          <div className="flex items-center gap-2.5 text-[var(--text-primary)]">
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="shrink-0"
            >
              <path
                d="M 19.8 7.5 L 12 3 L 4.2 7.5 L 4.2 16.5 L 12 21 L 19.8 16.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M 7.5 12 H 9.7 L 11.4 8.2 L 13.6 15.8 L 15.4 12"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="19.8" cy="12" r="2" fill="currentColor" />
            </svg>

            <h1 className="text-[15px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
              Kestirim SCADA
            </h1>
            <span
              aria-hidden="true"
              className="hidden h-[18px] w-px bg-[var(--border-subtle)] sm:inline-block"
            />
            <span className="hidden text-[12px] font-normal text-[var(--text-secondary)] sm:inline">
              XAI Komuta Merkezi
            </span>
          </div>

          {/* Sağ: Canlı WS, Model Hazırlık, Alarm Sayacı ve Tema Anahtarı */}
          <div className="flex flex-wrap items-center gap-2">
            {/* WebSocket Canlı Bağlantı */}
            <div
              className="inline-flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium"
              title="WebSocket /ws/live bağlantı durumu"
            >
              <span className={`h-2 w-2 rounded-full ${wsMeta.dotClass}`} />
              <span className={wsMeta.textClass}>{wsMeta.label}</span>
              <span className="telemetry-num hidden text-[11px] text-[var(--text-secondary)] md:inline">
                /ws/live
              </span>
            </div>

            {/* Backend & Model Hazırlık */}
            <div
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
              title={
                modelsReady && backendHealth
                  ? `Motor A: ${backendHealth.nasa_model} | Motor B: ${backendHealth.ai4i_binary_model} + ${backendHealth.ai4i_multiclass_model}`
                  : "Backend API erişilebilir değil"
              }
            >
              <Server className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span
                className={
                  modelsReady
                    ? "telemetry-num text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)]"
                }
              >
                {modelsReady ? "LSTM + XGBoost" : "Çevrimdışı"}
              </span>
            </div>

            {/* Aktif Alarm Sayacı */}
            <button
              type="button"
              onClick={() => onSelectTab("fleet")}
              className="scada-btn inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium"
              title="Kayıtlı canlı alarm sayısı"
            >
              {criticalAlarmCount > 0 ? (
                <span className="h-2 w-2 rounded-full bg-[var(--status-critical)]" />
              ) : alarmCount > 0 ? (
                <span className="h-2 w-2 rounded-full bg-[var(--status-warning)]" />
              ) : (
                <Bell className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
              <span className="text-[var(--text-secondary)]">Alarmlar</span>
              <span
                className={`telemetry-num font-semibold ${
                  criticalAlarmCount > 0
                    ? "text-[var(--status-critical)]"
                    : alarmCount > 0
                      ? "text-[var(--status-warning)]"
                      : "text-[var(--text-primary)]"
                }`}
              >
                {alarmCount}
              </span>
            </button>

            {/* Tek Tık Koyu / Açık Tema Anahtarı */}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç"
              }
              title={theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç"}
              className="scada-btn inline-flex h-8 w-8 items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Alt Sıra: 4 Ana SCADA Sekme Navigasyonu */}
        <nav
          aria-label="SCADA Ana Sekmeler"
          className="-mb-px flex items-center gap-1 overflow-x-auto"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors ${
                  isActive
                    ? "border-[var(--accent-border)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${
                    isActive
                      ? "text-[var(--accent)]"
                      : "text-[var(--text-secondary)]"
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
