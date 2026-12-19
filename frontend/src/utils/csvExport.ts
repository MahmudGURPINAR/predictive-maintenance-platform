import {
  FAULT_CLASS_LABELS,
  formatAlarmTransition,
} from "../constants/machines";
import type {
  AlarmOut,
  FaultClass,
  HealthStatus,
  MaintenanceRecipe,
  RoutedEngine,
  ShapContributor,
} from "../types/api";

const UTF8_BOM = "\uFEFF";
const FORMULA_RAW_PREFIX = /^[=+\-@\t\r]/;
const FORMULA_TRIMMED_PREFIX = /^[=+\-@]/;
const NEEDS_QUOTING = /[",\n\r]/;

/**
 * RFC 4180 + CSV formula-injection korumalı tek hücre dönüştürücü.
 * - Sonlu sayısal değerler doğrudan güvenli sayı olarak yazılır (negatif SHAP bozulmaz).
 * - Ham başlangıcı veya baştaki boşluklar sonrası =, +, -, @, \t, \r ile başlayan metinlere ' öneki eklenir.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  const raw = String(value);
  const neutralized =
    FORMULA_RAW_PREFIX.test(raw) || FORMULA_TRIMMED_PREFIX.test(raw.trimStart())
      ? `'${raw}`
      : raw;

  if (NEEDS_QUOTING.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildCsvContent(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[]
): string {
  const lines: string[] = [
    headers.map((cell) => sanitizeCsvCell(cell)).join(","),
    ...rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(",")),
  ];
  return `${UTF8_BOM}${lines.join("\r\n")}`;
}

function formatFileTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function downloadCsv(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildAlarmsCsv(alarms: readonly AlarmOut[]): string {
  const headers = [
    "Alarm ID",
    "Makine ID",
    "Kaynak",
    "Zaman (ISO)",
    "Döngü",
    "Önem",
    "Durum Geçişi",
    "Sağlık Skoru",
    "Tahmini RUL",
    "Arıza Olasılığı (%)",
    "Arıza Sınıfı",
    "Kök Sensör",
    "Bakım Reçetesi",
    "Mesaj",
  ] as const;

  const rows = alarms.map((alarm) => [
    alarm.id,
    alarm.machine_id,
    alarm.source_type,
    alarm.timestamp,
    alarm.cycle,
    alarm.severity === "critical" ? "KRİTİK" : "UYARI",
    formatAlarmTransition(alarm),
    Number(alarm.health_score.toFixed(2)),
    alarm.predicted_rul !== null ? Number(alarm.predicted_rul.toFixed(2)) : "",
    alarm.failure_probability !== null
      ? Number((alarm.failure_probability * 100).toFixed(2))
      : "",
    alarm.fault_class ?? "",
    alarm.root_cause_sensor,
    alarm.recipe_title,
    alarm.message,
  ]);

  return buildCsvContent(headers, rows);
}

export function exportAlarmsCsv(
  alarms: readonly AlarmOut[],
  machineId?: string
): void {
  const safeId = machineId ? machineId.replace(/[^A-Za-z0-9_-]/g, "") : "";
  const filename = safeId
    ? `kestirim-scada-${safeId}-alarmlar-${formatFileTimestamp()}.csv`
    : `kestirim-scada-alarmlar-${formatFileTimestamp()}.csv`;
  downloadCsv(filename, buildAlarmsCsv(alarms));
}

export interface MachineDetailXaiExportInput {
  machineId: string;
  displayName: string;
  engineLabel: string;
  routedEngine: RoutedEngine;
  timestamp: string | null;
  cycle: number | null;
  healthScore: number | null;
  status: HealthStatus | undefined;
  predictedRul: number | null;
  failureProbability: number | null;
  faultClass: FaultClass | null;
  inferenceMs: number | null;
  topShap: readonly ShapContributor[];
  recipe: MaintenanceRecipe | null;
}

export function buildMachineDetailXaiCsv(
  input: MachineDetailXaiExportInput
): string {
  const headers = [
    "Bölüm",
    "Alan / Sıra",
    "Değer / Etiket",
    "Ek Bilgi 1",
    "Ek Bilgi 2",
    "Ek Bilgi 3",
  ] as const;

  const rows: unknown[][] = [
    ["Makine Özeti", "Makine ID", input.machineId, "", "", ""],
    ["Makine Özeti", "Makine Adı", input.displayName, "", "", ""],
    ["Makine Özeti", "Motor", input.engineLabel, input.routedEngine, "", ""],
    ["Makine Özeti", "Zaman (ISO)", input.timestamp ?? "", "", "", ""],
    ["Makine Özeti", "Aktif Döngü", input.cycle ?? "", "", "", ""],
    [
      "Makine Özeti",
      "Sağlık Skoru",
      input.healthScore !== null ? Number(input.healthScore.toFixed(2)) : "",
      "0-100",
      "",
      "",
    ],
    ["Makine Özeti", "Durum", input.status ?? "VERİ BEKLENİYOR", "", "", ""],
    [
      "Makine Özeti",
      "Tahmini RUL (döngü)",
      input.predictedRul !== null ? Number(input.predictedRul.toFixed(2)) : "",
      "",
      "",
      "",
    ],
    [
      "Makine Özeti",
      "Arıza Olasılığı (%)",
      input.failureProbability !== null
        ? Number((input.failureProbability * 100).toFixed(2))
        : "",
      "",
      "",
      "",
    ],
    [
      "Makine Özeti",
      "Arıza Sınıfı",
      input.faultClass ?? "",
      input.faultClass ? FAULT_CLASS_LABELS[input.faultClass] : "",
      "",
      "",
    ],
    [
      "Makine Özeti",
      "Çıkarım Gecikmesi (ms)",
      input.inferenceMs !== null ? Number(input.inferenceMs.toFixed(2)) : "",
      "",
      "",
      "",
    ],
  ];

  // İlk 5 SHAP kök neden katkısı
  const topFive = input.topShap.slice(0, 5);
  if (topFive.length > 0) {
    rows.push([
      "SHAP (İlk 5)",
      "Sıra",
      "Sensör / Özellik Etiketi",
      "Özellik Kodu",
      "Ham SHAP Değeri",
      "Risk Yönü / Sensör Ölçümü",
    ]);
    topFive.forEach((item, idx) => {
      const dirLabel =
        item.direction === "risk_increase"
          ? "Riski Artırır"
          : "Riski Azaltır";
      const valText =
        item.feature_value !== null ? item.feature_value.toFixed(4) : "—";
      rows.push([
        "SHAP (İlk 5)",
        idx + 1,
        item.label,
        item.feature,
        Number(item.shap_value.toFixed(6)),
        `${dirLabel} | Ölçüm: ${valText}`,
      ]);
    });
  }

  // Türkçe Otomatik Bakım Reçetesi
  if (input.recipe) {
    rows.push(["Bakım Reçetesi", "Başlık", input.recipe.title, "", "", ""]);
    rows.push(["Bakım Reçetesi", "Öncelik", input.recipe.priority, "", "", ""]);
    rows.push([
      "Bakım Reçetesi",
      "Kök Neden Sensörü",
      input.recipe.root_cause_sensor,
      "",
      "",
      "",
    ]);
    rows.push(["Bakım Reçetesi", "Özet", input.recipe.summary, "", "", ""]);
    input.recipe.actions.forEach((action, idx) => {
      rows.push([
        "Bakım Reçetesi",
        `Adım ${idx + 1}`,
        action,
        "",
        "",
        "",
      ]);
    });
  }

  return buildCsvContent(headers, rows);
}

export function exportMachineDetailXaiCsv(
  input: MachineDetailXaiExportInput
): void {
  const safeId = input.machineId.replace(/[^A-Za-z0-9_-]/g, "") || "makine";
  const filename = `kestirim-scada-${safeId}-xai-${formatFileTimestamp()}.csv`;
  downloadCsv(filename, buildMachineDetailXaiCsv(input));
}
