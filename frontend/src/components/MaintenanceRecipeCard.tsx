import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Crosshair,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { FAULT_CLASS_LABELS, getSensorLabel } from "../constants/machines";
import type {
  FaultClass,
  HealthStatus,
  MaintenanceRecipe,
  RecipePriority,
} from "../types/api";

interface MaintenanceRecipeCardProps {
  recipe: MaintenanceRecipe | null | undefined;
  status?: HealthStatus;
  faultClass?: FaultClass | null;
  compact?: boolean;
}

function getPriorityStyle(priority: RecipePriority): {
  badge: string;
  border: string;
  accentText: string;
  Icon: typeof AlertOctagon;
} {
  if (priority === "KRİTİK") {
    return {
      badge: "bg-red-500/20 text-red-200 border border-red-500/45",
      border: "border-red-500/35",
      accentText: "text-red-300",
      Icon: AlertOctagon,
    };
  }
  if (priority === "ORTA") {
    return {
      badge: "bg-amber-500/20 text-amber-200 border border-amber-500/45",
      border: "border-amber-500/35",
      accentText: "text-amber-300",
      Icon: AlertTriangle,
    };
  }
  return {
    badge: "bg-emerald-500/15 text-emerald-200 border border-emerald-500/40",
    border: "border-emerald-500/30",
    accentText: "text-emerald-300",
    Icon: ShieldCheck,
  };
}

export function MaintenanceRecipeCard({
  recipe,
  status,
  faultClass,
  compact = false,
}: MaintenanceRecipeCardProps) {
  if (!recipe) {
    return (
      <section className="scada-panel flex flex-col items-center justify-center p-6 text-center">
        <Wrench className="h-8 w-8 text-slate-600" />
        <h3 className="mt-3 text-sm font-semibold text-slate-200">
          Otomatik Bakım Reçetesi
        </h3>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          Bakım reçetesi oluşturmak için canlı makine verisi bekleniyor.
        </p>
      </section>
    );
  }

  const pStyle = getPriorityStyle(recipe.priority);
  const PriorityIcon = pStyle.Icon;
  const rootLabel = getSensorLabel(recipe.root_cause_sensor);

  return (
    <section
      className={`scada-panel flex flex-col justify-between ${pStyle.border} ${
        compact ? "p-4" : "p-4 sm:p-5"
      }`}
    >
      <div className="space-y-3.5">
        {/* Üst Başlık ve Öncelik / Arıza Sınıfı Rozetleri */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 text-sky-400">
              <ClipboardCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Otomatik Bakım Reçetesi
              </p>
              {status && (
                <p className="text-[11px] text-slate-500">Durum: {status}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${pStyle.badge}`}
            >
              <PriorityIcon className="h-3 w-3" />
              ÖNCELİK: {recipe.priority}
            </span>

            {faultClass && (
              <span
                title={FAULT_CLASS_LABELS[faultClass]}
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold ${
                  faultClass === "Normal"
                    ? "border border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                    : "border border-red-500/45 bg-red-500/20 text-red-200"
                }`}
              >
                {faultClass}
              </span>
            )}
          </div>
        </div>

        {/* Reçete Başlığı ve Özeti */}
        <div>
          <h3 className={`text-sm font-bold leading-snug ${pStyle.accentText}`}>
            {recipe.title}
          </h3>
          {faultClass && faultClass !== "Normal" && (
            <p className="mt-1 text-[11px] font-medium text-red-300/90">
              Teşhis Edilen Sınıf: {FAULT_CLASS_LABELS[faultClass]}
            </p>
          )}
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            {recipe.summary}
          </p>
        </div>

        {/* Kök Neden Sensör Kutusu */}
        <div className="rounded-lg border border-slate-800 bg-[#0B1120]/75 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Crosshair className="h-3.5 w-3.5 text-sky-400" />
            <span>Baskın Kök Neden Sensörü</span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <span className="telemetry-num text-xs font-bold text-sky-300">
              {recipe.root_cause_sensor}
            </span>
            {rootLabel !== recipe.root_cause_sensor && (
              <span className="text-[11px] text-slate-300">{rootLabel}</span>
            )}
          </div>
        </div>

        {/* Numaralı Somut Bakım Aksiyonları */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Önerilen Müdahale Adımları ({recipe.actions.length})
          </p>
          <ol className="space-y-2">
            {recipe.actions.map((action, idx) => (
              <li
                key={`${idx}-${action.slice(0, 24)}`}
                className="flex items-start gap-2.5 rounded-lg border border-slate-800/80 bg-slate-900/55 px-3 py-2 text-xs text-slate-200"
              >
                <span className="telemetry-num mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-[11px] font-bold text-sky-300 ring-1 ring-inset ring-sky-500/35">
                  {idx + 1}
                </span>
                <span className="flex-1 leading-relaxed">{action}</span>
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
