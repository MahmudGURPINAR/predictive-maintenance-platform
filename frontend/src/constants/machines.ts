import type {
  AlarmOut,
  AlarmSeverity,
  FaultClass,
  HealthColor,
  HealthStatus,
  RoutedEngine,
} from "../types/api";

export type TabId = "fleet" | "detail" | "whatif" | "models";

export interface MachineMeta {
  machine_id: string;
  display_name: string;
  subtitle: string;
  source_type: RoutedEngine;
  engine_label: string;
  profile_hint: "Sağlıklı" | "Yavaş Aşınan" | "Kritik";
  key_sensors: string[];
}

export const MACHINE_CATALOG: readonly MachineMeta[] = [
  {
    machine_id: "MCH-001",
    display_name: "Turbofan Motor #1",
    subtitle: "NASA FD001 — Test Ünitesi #12 (217 Döngü)",
    source_type: "nasa_rul",
    engine_label: "Motor A — Turbofan RUL",
    profile_hint: "Sağlıklı",
    key_sensors: ["s4", "s11", "s15", "s9"],
  },
  {
    machine_id: "MCH-002",
    display_name: "Turbofan Motor #2",
    subtitle: "NASA FD001 — Test Ünitesi #17 (165 Döngü)",
    source_type: "nasa_rul",
    engine_label: "Motor A — Turbofan RUL",
    profile_hint: "Yavaş Aşınan",
    key_sensors: ["s4", "s11", "s15", "s9"],
  },
  {
    machine_id: "MCH-003",
    display_name: "Turbofan Motor #3",
    subtitle: "NASA FD001 — Test Ünitesi #34 (203 Döngü)",
    source_type: "nasa_rul",
    engine_label: "Motor A — Turbofan RUL",
    profile_hint: "Kritik",
    key_sensors: ["s4", "s11", "s15", "s9"],
  },
  {
    machine_id: "MCH-004",
    display_name: "CNC İşleme Tezgahı #1",
    subtitle: "AI4I 2020 — Görülmemiş Test Profili (120 Döngü)",
    source_type: "ai4i_fault",
    engine_label: "Motor B — Endüstriyel Tezgah",
    profile_hint: "Sağlıklı",
    key_sensors: ["torque", "rpm", "tool_wear", "process_temp"],
  },
  {
    machine_id: "MCH-005",
    display_name: "CNC İşleme Tezgahı #2",
    subtitle: "AI4I 2020 — Görülmemiş Test Profili (120 Döngü)",
    source_type: "ai4i_fault",
    engine_label: "Motor B — Endüstriyel Tezgah",
    profile_hint: "Yavaş Aşınan",
    key_sensors: ["torque", "rpm", "tool_wear", "process_temp"],
  },
  {
    machine_id: "MCH-006",
    display_name: "CNC İşleme Tezgahı #3",
    subtitle: "AI4I 2020 — Görülmemiş Test Profili (120 Döngü)",
    source_type: "ai4i_fault",
    engine_label: "Motor B — Endüstriyel Tezgah",
    profile_hint: "Kritik",
    key_sensors: ["torque", "rpm", "tool_wear", "process_temp"],
  },
] as const;

export const MACHINE_MAP: Record<string, MachineMeta> = Object.fromEntries(
  MACHINE_CATALOG.map((item) => [item.machine_id, item])
);

export const NASA_SENSOR_LABELS: Record<string, string> = {
  op1: "Çalışma Ayarı 1 (İrtifa)",
  op2: "Çalışma Ayarı 2 (Mach Sayısı)",
  op3: "Çalışma Ayarı 3 (Gaz Kolu Açısı)",
  s1: "Fan Giriş Sıcaklığı (T2)",
  s2: "Alçak Basınç Kompresörü Çıkış Sıcaklığı (T24)",
  s3: "Yüksek Basınç Kompresörü Çıkış Sıcaklığı (T30)",
  s4: "Alçak Basınç Türbini Çıkış Sıcaklığı (T50)",
  s5: "Fan Giriş Basıncı (P2)",
  s6: "Bypass Kanalı Toplam Basıncı (P15)",
  s7: "Yüksek Basınç Kompresörü Çıkış Basıncı (P30)",
  s8: "Fiziksel Fan Hızı (Nf)",
  s9: "Fiziksel Çekirdek Hızı (Nc)",
  s10: "Motor Basınç Oranı (epr)",
  s11: "Yüksek Basınç Kompresörü Statik Basıncı (Ps30)",
  s12: "Yakıt Akışı / Statik Basınç Oranı (phi)",
  s13: "Düzeltilmiş Fan Hızı (NRf)",
  s14: "Düzeltilmiş Çekirdek Hızı (NRc)",
  s15: "Bypass Oranı (BPR)",
  s16: "Yanma Odası Yakıt-Hava Oranı (farB)",
  s17: "Hava Çekiş Entalpisi (htBleed)",
  s18: "İstenen Fan Hızı (Nf_dmd)",
  s19: "İstenen Düzeltilmiş Fan Hızı (PCNfR_dmd)",
  s20: "Yüksek Basınç Türbini Soğutma Havası (W31)",
  s21: "Alçak Basınç Türbini Soğutma Havası (W32)",
};

export const AI4I_SENSOR_LABELS: Record<string, string> = {
  type: "Ürün Kalite Tipi (L/M/H)",
  type_code: "Ürün Kalite Tipi (L/M/H)",
  air_temp: "Ortam Hava Sıcaklığı [K]",
  process_temp: "Proses Sıcaklığı [K]",
  rpm: "Dönüş Hızı [rpm]",
  torque: "Tork [Nm]",
  tool_wear: "Takım Aşınması [dk]",
  temp_diff: "Sıcaklık Farkı (Proses - Hava) [K]",
  mech_power: "Mekanik Güç İndeksi (Tork × RPM)",
  wear_torque: "Aşınma-Tork Yükü (Aşınma × Tork)",
};

export const FAULT_CLASS_LABELS: Record<FaultClass, string> = {
  Normal: "Normal Çalışma",
  TWF: "Takım Aşınması Arızası (TWF)",
  HDF: "Isı Dağılımı Arızası (HDF)",
  PWF: "Güç Arızası (PWF)",
  OSF: "Aşırı Gerilme Arızası (OSF)",
};

export function getSensorLabel(sensorKey: string): string {
  return (
    NASA_SENSOR_LABELS[sensorKey] ??
    AI4I_SENSOR_LABELS[sensorKey] ??
    sensorKey
  );
}

export interface StatusStyle {
  badge: string;
  dot: string;
  border: string;
  text: string;
  bar: string;
  hex: string;
}

export function getStatusBadgeStyle(color: HealthColor | undefined): StatusStyle {
  switch (color) {
    case "green":
      return {
        badge:
          "bg-[var(--bg-elevated)] text-[var(--status-healthy)] border border-[color-mix(in_srgb,var(--status-healthy)_35%,var(--border-subtle))]",
        dot: "bg-[var(--status-healthy)]",
        border: "border-[var(--border-subtle)]",
        text: "text-[var(--status-healthy)]",
        bar: "bg-[var(--status-healthy)]",
        hex: "var(--status-healthy)",
      };
    case "yellow":
      return {
        badge:
          "bg-[var(--bg-elevated)] text-[var(--status-warning)] border border-[color-mix(in_srgb,var(--status-warning)_38%,var(--border-subtle))]",
        dot: "bg-[var(--status-warning)]",
        border:
          "border-[color-mix(in_srgb,var(--status-warning)_40%,var(--border-subtle))]",
        text: "text-[var(--status-warning)]",
        bar: "bg-[var(--status-warning)]",
        hex: "var(--status-warning)",
      };
    case "red":
      return {
        badge:
          "bg-[var(--bg-elevated)] text-[var(--status-critical)] border border-[color-mix(in_srgb,var(--status-critical)_42%,var(--border-subtle))]",
        dot: "bg-[var(--status-critical)]",
        border:
          "border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))]",
        text: "text-[var(--status-critical)]",
        bar: "bg-[var(--status-critical)]",
        hex: "var(--status-critical)",
      };
    default:
      return {
        badge:
          "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]",
        dot: "bg-[var(--text-secondary)]",
        border: "border-[var(--border-subtle)]",
        text: "text-[var(--text-secondary)]",
        bar: "bg-[var(--border-strong)]",
        hex: "var(--text-secondary)",
      };
  }
}

export function getHealthBarColor(color: HealthColor | undefined): string {
  return getStatusBadgeStyle(color).bar;
}

export function getSeverityStyle(severity: AlarmSeverity): {
  badge: string;
  dot: string;
  border: string;
  text: string;
  label: string;
} {
  if (severity === "critical") {
    return {
      badge:
        "bg-[var(--bg-elevated)] text-[var(--status-critical)] border border-[color-mix(in_srgb,var(--status-critical)_40%,var(--border-subtle))]",
      dot: "bg-[var(--status-critical)]",
      border: "border-l-[var(--status-critical)]",
      text: "text-[var(--status-critical)]",
      label: "KRİTİK",
    };
  }
  return {
    badge:
      "bg-[var(--bg-elevated)] text-[var(--status-warning)] border border-[color-mix(in_srgb,var(--status-warning)_40%,var(--border-subtle))]",
    dot: "bg-[var(--status-warning)]",
    border: "border-l-[var(--status-warning)]",
    text: "text-[var(--status-warning)]",
    label: "UYARI",
  };
}

export function formatHealthStatusLabel(status: HealthStatus | undefined): string {
  return status ?? "VERİ BEKLENİYOR";
}

const CRITICAL_CLASS_CHANGE_RE =
  /KRİTİK SINIF DEĞİŞİMİ:\s*([A-Z]+(?:\s*(?:→|->)\s*[A-Z]+)?)/;
const CLASS_CHANGE_RE =
  /SINIF DEĞİŞİMİ:\s*([A-Z]+(?:\s*(?:→|->)\s*[A-Z]+)?)/;

/**
 * Alarm durum geçiş metnini backend + frontend + CSV genelinde tutarlı biçimlendirir.
 * Aynı kritik seviyede arıza sınıfı değiştiğinde "ACİL MÜDAHALE → ACİL MÜDAHALE" yerine
 * "KRİTİK SINIF DEĞİŞİMİ: <ÖNCEKİ> → <YENİ>" (veya önceki sınıf yoksa "<YENİ>") döner.
 */
export function formatAlarmTransition(alarm: AlarmOut): string {
  if (alarm.previous_status && alarm.previous_status !== alarm.status) {
    return `${alarm.previous_status} → ${alarm.status}`;
  }

  if (alarm.previous_status && alarm.previous_status === alarm.status) {
    const criticalMatch = alarm.message?.match(CRITICAL_CLASS_CHANGE_RE);
    if (criticalMatch?.[1]) {
      return `KRİTİK SINIF DEĞİŞİMİ: ${criticalMatch[1].replace(/\s*->\s*/g, " → ")}`;
    }

    if (alarm.status === "ACİL MÜDAHALE") {
      if (alarm.fault_class && alarm.fault_class !== "Normal") {
        return `KRİTİK SINIF DEĞİŞİMİ: ${alarm.fault_class}`;
      }
      return alarm.status;
    }

    const classMatch = alarm.message?.match(CLASS_CHANGE_RE);
    if (classMatch?.[1]) {
      return `SINIF DEĞİŞİMİ: ${classMatch[1].replace(/\s*->\s*/g, " → ")}`;
    }

    if (alarm.fault_class && alarm.fault_class !== "Normal") {
      return `SINIF DEĞİŞİMİ: ${alarm.fault_class}`;
    }

    return alarm.status;
  }

  return alarm.status;
}
