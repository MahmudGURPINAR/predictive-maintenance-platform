import type {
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
          "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40",
        dot: "bg-emerald-400",
        border: "border-emerald-500/35",
        text: "text-emerald-400",
        bar: "bg-emerald-500",
        hex: "#10B981",
      };
    case "yellow":
      return {
        badge: "bg-amber-500/15 text-amber-300 border border-amber-500/40",
        dot: "bg-amber-400",
        border: "border-amber-500/40",
        text: "text-amber-400",
        bar: "bg-amber-500",
        hex: "#F59E0B",
      };
    case "red":
      return {
        badge: "bg-red-500/15 text-red-300 border border-red-500/45",
        dot: "bg-red-400",
        border: "border-red-500/45",
        text: "text-red-400",
        bar: "bg-red-500",
        hex: "#EF4444",
      };
    default:
      return {
        badge: "bg-slate-700/40 text-slate-300 border border-slate-600/50",
        dot: "bg-slate-400",
        border: "border-slate-700",
        text: "text-slate-400",
        bar: "bg-slate-600",
        hex: "#64748B",
      };
  }
}

export function getHealthBarColor(color: HealthColor | undefined): string {
  return getStatusBadgeStyle(color).bar;
}

export function getSeverityStyle(severity: AlarmSeverity): {
  badge: string;
  border: string;
  label: string;
} {
  if (severity === "critical") {
    return {
      badge: "bg-red-500/20 text-red-300 border border-red-500/45",
      border: "border-l-red-500",
      label: "KRİTİK",
    };
  }
  return {
    badge: "bg-amber-500/20 text-amber-300 border border-amber-500/45",
    border: "border-l-amber-500",
    label: "UYARI",
  };
}

export function formatHealthStatusLabel(status: HealthStatus | undefined): string {
  return status ?? "VERİ BEKLENİYOR";
}
