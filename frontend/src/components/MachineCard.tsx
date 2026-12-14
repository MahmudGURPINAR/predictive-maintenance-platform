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
  strokeHex: string;
}

function HealthSparkline({ history, strokeHex }: SparklineProps) {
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

  // 75 (sarı eşik) ve 40 (kırmızı eşik) referans çizgileri
  const y75 = (3 + ((100 - 75) / 100) * 30).toFixed(1);
  const y40 = (3 + ((100 - 40) / 100) * 30).toFixed(1);

  return (
    <div className="h-10 w-full overflow-hidden rounded-md border border-slate-800/80 bg-[#0B1120]/70 px-1 py-0.5">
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
          stroke="#F59E0B"
          strokeOpacity="0.22"
          strokeDasharray="3 3"
          strokeWidth="0.8"
        />
        <line
          x1="0"
          y1={y40}
          x2="160"
          y2={y40}
          stroke="#EF4444"
          strokeOpacity="0.28"
          strokeDasharray="3 3"
          strokeWidth="0.8"
        />
        <polygon points={areaPoints} fill={strokeHex} fillOpacity="0.12" />
        <polyline
          fill="none"
          stroke={strokeHex}
          strokeWidth="1.8"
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
  const isCritical = prediction?.status === "ACİL MÜDAHALE";
  const topShap = prediction?.top_shap?.[0] ?? null;

  const clampedHealth =
    prediction !== undefined
      ? Math.max(0, Math.min(100, prediction.health_score))
      : 0;

  return (
    <button
      type="button"
      onClick={() => onSelect(meta.machine_id)}
      className={`group scada-card flex w-full flex-col justify-between gap-3 p-4 text-left transition-all ${
        isCritical
          ? "border-red-500/60 shadow-[0_0_24px_rgba(239,68,68,0.14)]"
          : style.border
      } ${
        isSelected
          ? "ring-2 ring-sky-400/75"
          : "hover:border-slate-500/80 hover:bg-[#1B2840]"
      }`}
    >
      {/* Üst Satır: Makine Kimliği & Durum Rozeti */}
      <div className="flex w-full items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="telemetry-num rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-bold text-sky-300 ring-1 ring-inset ring-sky-500/30">
              {meta.machine_id}
            </span>
            {prediction?.source_type === "iot_esp32" && (
              <span className="rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-purple-300 ring-1 ring-inset ring-purple-500/35">
                ESP32
              </span>
            )}
          </div>
          <h3 className="mt-1.5 truncate text-sm font-semibold text-slate-100">
            {meta.display_name}
          </h3>
          <p className="truncate text-[11px] text-slate-400">
            {meta.engine_label}
          </p>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold tracking-wide ${style.badge}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${style.dot} ${
              isCritical ? "animate-ping" : ""
            }`}
          />
          {formatHealthStatusLabel(prediction?.status)}
        </span>
      </div>

      {/* Gövde: Idle veya Canlı Telemetri */}
      {!prediction ? (
        <div className="flex flex-1 flex-col justify-between gap-3 rounded-lg border border-dashed border-slate-800 bg-[#0B1120]/60 p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-slate-400">Sağlık Skoru</span>
            <span className="telemetry-num text-2xl font-bold text-slate-500">
              —
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Akışı başlatmak için üst bardan{" "}
            <span className="font-semibold text-emerald-300">Başlat</span>
            &apos;a basın.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-3">
          {/* Sağlık Skoru + İlerleme Çubuğu */}
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Sağlık Skoru
              </span>
              <div className="flex items-baseline gap-1">
                <span
                  className={`telemetry-num text-2xl font-bold ${style.text}`}
                >
                  {prediction.health_score.toFixed(1)}
                </span>
                <span className="telemetry-num text-xs text-slate-500">
                  / 100
                </span>
              </div>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
              <div
                className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                style={{ width: `${clampedHealth}%` }}
              />
            </div>
          </div>

          {/* Motor A (RUL) veya Motor B (Arıza Riski + Sınıf) */}
          <div className="rounded-lg border border-slate-800/90 bg-[#0B1120]/75 px-3 py-2">
            {prediction.routed_engine === "nasa_rul" ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">Kalan Ömür (RUL)</span>
                <span className="telemetry-num font-bold text-slate-100">
                  {prediction.predicted_rul !== null
                    ? `${prediction.predicted_rul.toFixed(1)} / 125 döngü`
                    : "—"}
                </span>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">Arıza Riski</span>
                  <span className="telemetry-num font-bold text-slate-100">
                    {prediction.failure_probability !== null
                      ? `%${(prediction.failure_probability * 100).toFixed(1)}`
                      : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">Arıza Sınıfı</span>
                  {prediction.fault_class ? (
                    <span
                      title={FAULT_CLASS_LABELS[prediction.fault_class]}
                      className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold ${
                        prediction.fault_class === "Normal"
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/35"
                          : "bg-red-500/20 text-red-300 ring-1 ring-inset ring-red-500/45"
                      }`}
                    >
                      {prediction.fault_class}
                    </span>
                  ) : (
                    <span className="telemetry-num text-slate-500">—</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Gerçek Sağlık Geçmişi Mini Sparkline (>=2 gerçek nokta varsa) */}
          {history && history.length >= 2 && (
            <HealthSparkline history={history} strokeHex={style.hex} />
          )}

          {/* #1 Baskın Kök Neden (TreeExplainer SHAP) */}
          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-2">
            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <span>#1 Baskın Kök Neden (SHAP)</span>
              {topShap && (
                <span
                  className={`telemetry-num font-bold ${
                    topShap.direction === "risk_increase"
                      ? "text-red-400"
                      : "text-emerald-400"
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
                  <TrendingUp className="h-3.5 w-3.5 shrink-0 text-red-400" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                )}
                <span
                  className="truncate font-medium text-slate-200"
                  title={topShap.label}
                >
                  {topShap.label}
                </span>
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>SHAP katkısı hesaplanmadı</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Alt Bilgi Satırı: Döngü, Gecikme ve Detay Yönlendirmesi */}
      <div className="flex w-full items-center justify-between border-t border-slate-800/90 pt-2.5 text-[11px] text-slate-400">
        <div className="flex items-center gap-2.5">
          <span className="telemetry-num font-medium text-slate-300">
            {prediction ? `Döngü #${prediction.cycle}` : meta.profile_hint}
          </span>
          {prediction && (
            <span className="telemetry-num inline-flex items-center gap-1 text-slate-500">
              <Clock className="h-3 w-3" />
              {prediction.inference_ms.toFixed(1)} ms
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 font-semibold text-sky-400 transition-transform group-hover:translate-x-0.5">
          <span>Detay &amp; XAI</span>
          <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </button>
  );
});
