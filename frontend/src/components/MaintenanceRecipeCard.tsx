import {
  CheckCircle2,
  ClipboardCheck,
  Crosshair,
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
  dot: string;
  border: string;
  accentText: string;
} {
  if (priority === "KRİTİK") {
    return {
      badge:
        "bg-[var(--bg-elevated)] text-[var(--status-critical)] border border-[color-mix(in_srgb,var(--status-critical)_42%,var(--border-subtle))]",
      dot: "bg-[var(--status-critical)]",
      border:
        "border-[color-mix(in_srgb,var(--status-critical)_42%,var(--border-subtle))]",
      accentText: "text-[var(--status-critical)]",
    };
  }
  if (priority === "ORTA") {
    return {
      badge:
        "bg-[var(--bg-elevated)] text-[var(--status-warning)] border border-[color-mix(in_srgb,var(--status-warning)_40%,var(--border-subtle))]",
      dot: "bg-[var(--status-warning)]",
      border:
        "border-[color-mix(in_srgb,var(--status-warning)_40%,var(--border-subtle))]",
      accentText: "text-[var(--status-warning)]",
    };
  }
  return {
    badge:
      "bg-[var(--bg-elevated)] text-[var(--status-healthy)] border border-[color-mix(in_srgb,var(--status-healthy)_38%,var(--border-subtle))]",
    dot: "bg-[var(--status-healthy)]",
    border: "border-[var(--border-subtle)]",
    accentText: "text-[var(--status-healthy)]",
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
        <Wrench className="h-7 w-7 text-[var(--text-secondary)]" />
        <h3 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
          Otomatik Bakım Reçetesi
        </h3>
        <p className="mt-1 max-w-xs text-xs text-[var(--text-secondary)]">
          Bakım reçetesi oluşturmak için canlı makine verisi bekleniyor.
        </p>
      </section>
    );
  }

  const pStyle = getPriorityStyle(recipe.priority);
  const rootLabel = getSensorLabel(recipe.root_cause_sensor);

  return (
    <section
      className={`scada-panel flex flex-col justify-between ${pStyle.border} ${
        compact ? "p-4" : "p-4 sm:p-5"
      }`}
    >
      <div className="space-y-3.5">
        {/* Üst Başlık ve Öncelik / Arıza Sınıfı */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              <ClipboardCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Otomatik Bakım Reçetesi
              </p>
              {status && (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Durum: {status}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ${pStyle.badge}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${pStyle.dot}`} />
              Öncelik: {recipe.priority}
            </span>

            {faultClass && (
              <span
                title={FAULT_CLASS_LABELS[faultClass]}
                className={`telemetry-num inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  faultClass === "Normal"
                    ? "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--status-healthy)]"
                    : "border-[color-mix(in_srgb,var(--status-critical)_42%,var(--border-subtle))] bg-[var(--bg-elevated)] text-[var(--status-critical)]"
                }`}
              >
                {faultClass}
              </span>
            )}
          </div>
        </div>

        {/* Reçete Başlığı ve Özeti */}
        <div>
          <h3
            className={`text-[14px] font-semibold leading-snug ${pStyle.accentText}`}
          >
            {recipe.title}
          </h3>
          {faultClass && faultClass !== "Normal" && (
            <p className="mt-1 text-[11px] font-medium text-[var(--status-critical)]">
              Teşhis Edilen Sınıf: {FAULT_CLASS_LABELS[faultClass]}
            </p>
          )}
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
            {recipe.summary}
          </p>
        </div>

        {/* Kök Neden Sensör Kutusu */}
        <div className="scada-inset px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <Crosshair className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Baskın Kök Neden Sensörü</span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <span className="telemetry-num text-xs font-semibold text-[var(--text-primary)]">
              {recipe.root_cause_sensor}
            </span>
            {rootLabel !== recipe.root_cause_sensor && (
              <span className="text-[11px] text-[var(--text-secondary)]">
                {rootLabel}
              </span>
            )}
          </div>
        </div>

        {/* Numaralı Somut Bakım Aksiyonları */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            Önerilen Müdahale Adımları ({recipe.actions.length})
          </p>
          <ol className="space-y-2">
            {recipe.actions.map((action, idx) => (
              <li
                key={`${idx}-${action.slice(0, 24)}`}
                className="scada-inset flex items-start gap-2.5 px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                <span className="telemetry-num mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--accent)]">
                  {idx + 1}
                </span>
                <span className="flex-1 leading-relaxed">{action}</span>
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
