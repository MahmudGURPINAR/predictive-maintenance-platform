import {
  AlertTriangle,
  ArrowRight,
  Clock,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { memo, useMemo } from "react";
import {
  FAULT_CLASS_LABELS,
  type MachineMeta,
  formatHealthStatusLabel,
  getStatusBadgeStyle,
} from "../constants/machines";
import type { PredictionResult } from "../types/api";

interface MachineCardProps {
  meta: MachineMeta;
  prediction?: PredictionResult;
  history?: PredictionResult[];
  isSelected: boolean;
  onSelect: (machineId: string) => void;
}

interface SparklineProps {
  history: PredictionResult[];
  strokeColor: string;
}

function HealthSparkline({ history, strokeColor }: SparklineProps) {
  const { polylinePoints, areaPoints } = useMemo(() => {
    const width = 160;
    const height = 36;
    const padY = 3;
    const usableH = height - padY * 2;
    const count = history.length;

    const coords = history.map((item, idx) => {
      const x = count <= 1 ? width : (idx / (count - 1)) * width;
      const clamped = Math.max(0, Math.min(100, item.health_score));
      const y = padY + ((100 - clamped) / 100) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const line = coords.join(" ");
    const area = `0,${height} ${line} ${width},${height}`;
    return { polylinePoints: line, areaPoints: area };
  }, [history]);

  // 75 (uyarı eşiği) ve 40 (kritik eşik) referans çizgileri
  const y75 = (3 + ((100 - 75) / 100) * 30).toFixed(1);
  const y40 = (3 + ((100 - 40) / 100) * 30).toFixed(1);

  return (
    <div className="h-10 w-full overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5">
      <svg
        viewBox="0 0 160 36"
        preserveAspectRatio="none"
        className="h-full w-full"
        aria-hidden="true"
      >
        <line
          x1="0"
          y1={y75}
          x2="160"
          y2={y75}
          stroke="var(--status-warning)"
          strokeOpacity="0.3"
          strokeDasharray="3 3"
          strokeWidth="0.8"
        />
        <line
          x1="0"
          y1={y40}
          x2="160"
          y2={y40}
          stroke="var(--status-critical)"
          strokeOpacity="0.35"
          strokeDasharray="3 3"
          strokeWidth="0.8"
        />
        <polygon points={areaPoints} fill={strokeColor} fillOpacity="0.1" />
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.6"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polylinePoints}
        />
      </svg>
    </div>
  );
}

export const MachineCard = memo(function MachineCard({
  meta,
  prediction,
  history,
  isSelected,
  onSelect,
}: MachineCardProps) {
  const style = getStatusBadgeStyle(prediction?.color);
  const topShap = prediction?.top_shap?.[0] ?? null;

  const clampedHealth =
    prediction !== undefined
      ? Math.max(0, Math.min(100, prediction.health_score))
      : 0;

  return (
    <button
      type="button"
      onClick={() => onSelect(meta.machine_id)}
      className={`group scada-card flex w-full flex-col justify-between gap-3 p-4 text-left transition-colors ${
        isSelected
          ? "border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]"
          : `${style.border} hover:border-[var(--border-strong)]`
      }`}
    >
      {/* Üst Satır: Makine Kimliği & Durum Etiketi */}
      <div className="flex w-full items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="telemetry-num text-[11px] font-medium text-[var(--text-secondary)]">
              {meta.machine_id}
            </span>
            {prediction?.source_type === "iot_esp32" && (
              <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                ESP32
              </span>
            )}
          </div>
          <h3 className="mt-1 truncate text-[14px] font-semibold text-[var(--text-primary)]">
            {meta.display_name}
          </h3>
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            {meta.engine_label}
          </p>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ${style.badge}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
          {formatHealthStatusLabel(prediction?.status)}
        </span>
      </div>

      {/* Gövde: Idle veya Canlı Telemetri */}
      {!prediction ? (
        <div className="flex flex-1 flex-col justify-between gap-3 rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-[var(--text-secondary)]">
              Sağlık Skoru
            </span>
            <span className="telemetry-num text-2xl font-semibold text-[var(--text-secondary)]">
              —
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
            Akışı başlatmak için üst bardan{" "}
            <span className="font-semibold text-[var(--text-primary)]">
              Başlat
            </span>
            &apos;a basın.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-3">
          {/* Sağlık Skoru + İlerleme Çubuğu */}
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-[var(--text-secondary)]">
                Sağlık Skoru
              </span>
              <div className="flex items-baseline gap-1">
                <span
                  className={`telemetry-num text-2xl font-semibold ${style.text}`}
                >
                  {prediction.health_score.toFixed(1)}
                </span>
                <span className="telemetry-num text-xs text-[var(--text-secondary)]">
                  / 100
                </span>
              </div>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                style={{ width: `${clampedHealth}%` }}
              />
            </div>
          </div>

          {/* Motor A (RUL) veya Motor B (Arıza Riski + Sınıf) */}
          <div className="scada-inset px-3 py-2">
            {prediction.routed_engine === "nasa_rul" ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Kalan Ömür (RUL)
                </span>
                <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                  {prediction.predicted_rul !== null
                    ? `${prediction.predicted_rul.toFixed(1)} / 125 döngü`
                    : "—"}
                </span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Arıza Riski
                  </span>
                  <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                    {prediction.failure_probability !== null
                      ? `%${(prediction.failure_probability * 100).toFixed(1)}`
                      : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Arıza Sınıfı
                  </span>
                  {prediction.fault_class ? (
                    <span
                      title={FAULT_CLASS_LABELS[prediction.fault_class]}
                      className={`telemetry-num inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
                        prediction.fault_class === "Normal"
                          ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--status-healthy)]"
                          : "border-[color-mix(in_srgb,var(--status-critical)_40%,var(--border-subtle))] bg-[var(--bg-surface)] text-[var(--status-critical)]"
                      }`}
                    >
                      {prediction.fault_class}
                    </span>
                  ) : (
                    <span className="telemetry-num text-[var(--text-secondary)]">
                      —
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Gerçek Sağlık Geçmişi Mini Sparkline (>=2 gerçek nokta varsa) */}
          {history && history.length >= 2 && (
            <HealthSparkline history={history} strokeColor={style.hex} />
          )}

          {/* #1 Baskın Kök Neden (TreeExplainer SHAP) */}
          <div className="scada-inset px-2.5 py-2">
            <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>#1 Baskın Kök Neden (SHAP)</span>
              {topShap && (
                <span
                  className={`telemetry-num font-semibold ${
                    topShap.direction === "risk_increase"
                      ? "text-[var(--status-critical)]"
                      : "text-[var(--status-healthy)]"
                  }`}
                >
                  {topShap.shap_value >= 0 ? "+" : ""}
                  {topShap.shap_value.toFixed(2)}
                </span>
              )}
            </div>
            {topShap ? (
              <div className="mt-1 flex items-center gap-1.5 text-xs">
                {topShap.direction === "risk_increase" ? (
                  <TrendingUp className="h-3.5 w-3.5 shrink-0 text-[var(--status-critical)]" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--status-healthy)]" />
                )}
                <span
                  className="truncate font-medium text-[var(--text-primary)]"
                  title={topShap.label}
                >
                  {topShap.label}
                </span>
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>SHAP katkısı hesaplanmadı</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Alt Bilgi Satırı: Döngü, Gecikme ve Detay Yönlendirmesi */}
      <div className="flex w-full items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5">
          <span className="telemetry-num font-medium text-[var(--text-primary)]">
            {prediction ? `Döngü #${prediction.cycle}` : meta.profile_hint}
          </span>
          {prediction && (
            <span className="telemetry-num inline-flex items-center gap-1 text-[var(--text-secondary)]">
              <Clock className="h-3 w-3" />
              {prediction.inference_ms.toFixed(1)} ms
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)] transition-transform group-hover:translate-x-0.5">
          <span>Detay &amp; XAI</span>
          <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </button>
  );
});
