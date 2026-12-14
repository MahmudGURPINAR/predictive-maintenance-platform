import { Cpu, Flame, Radio, Wrench } from "lucide-react";
import { useMemo } from "react";
import { MACHINE_CATALOG, type MachineMeta } from "../constants/machines";
import type { WsConnectionStatus } from "../hooks/useLiveFleet";
import type {
  AlarmOut,
  PredictionResult,
  SimulatorControlRequest,
  SimulatorStatusResponse,
} from "../types/api";
import { LiveAlarmFeed } from "./LiveAlarmFeed";
import { MachineCard } from "./MachineCard";
import { SimulatorControlBar } from "./SimulatorControlBar";

interface FleetOverviewTabProps {
  machines: Record<string, PredictionResult>;
  machineHistory: Record<string, PredictionResult[]>;
  alarms: AlarmOut[];
  simulatorStatus: SimulatorStatusResponse | null;
  wsStatus: WsConnectionStatus;
  controlLoading: boolean;
  controlError: string | null;
  selectedMachineId: string;
  onControl: (
    payload: SimulatorControlRequest
  ) => Promise<SimulatorStatusResponse | null>;
  onSelectMachine: (machineId: string) => void;
}

const MOTOR_A_MACHINES = MACHINE_CATALOG.filter(
  (m) => m.source_type === "nasa_rul"
);
const MOTOR_B_MACHINES = MACHINE_CATALOG.filter(
  (m) => m.source_type === "ai4i_fault"
);
const CATALOG_ID_SET = new Set(MACHINE_CATALOG.map((m) => m.machine_id));

function buildDynamicIoTMeta(pred: PredictionResult): MachineMeta {
  const isNasa = pred.routed_engine === "nasa_rul";
  return {
    machine_id: pred.machine_id,
    display_name: `Harici IoT Cihazı (${pred.machine_id})`,
    subtitle:
      pred.source_type === "iot_esp32"
        ? "Donanımdan Bağımsız ESP32/IoT Akışı"
        : "Harici Telemetri Kaynağı",
    source_type: pred.routed_engine,
    engine_label: isNasa
      ? "Harici IoT → Motor A (Turbofan RUL)"
      : "Harici IoT → Motor B (Arıza Teşhisi)",
    profile_hint: "Sağlıklı",
    key_sensors: isNasa
      ? ["s4", "s11", "s15", "s9"]
      : ["torque", "rpm", "tool_wear", "process_temp"],
  };
}

export function FleetOverviewTab({
  machines,
  machineHistory,
  alarms,
  simulatorStatus,
  wsStatus,
  controlLoading,
  controlError,
  selectedMachineId,
  onControl,
  onSelectMachine,
}: FleetOverviewTabProps) {
  const externalMachines = useMemo(() => {
    return Object.values(machines)
      .filter((pred) => !CATALOG_ID_SET.has(pred.machine_id))
      .sort((a, b) => a.machine_id.localeCompare(b.machine_id));
  }, [machines]);

  const availableMachineIds = useMemo(() => {
    const ids = new Set<string>(MACHINE_CATALOG.map((m) => m.machine_id));
    for (const pred of externalMachines) {
      ids.add(pred.machine_id);
    }
    for (const alarm of alarms) {
      ids.add(alarm.machine_id);
    }
    return Array.from(ids);
  }, [alarms, externalMachines]);

  return (
    <div className="space-y-5">
      {/* Üst: Simülatör Kontrol & Filo KPI Barı */}
      <SimulatorControlBar
        simulatorStatus={simulatorStatus}
        machines={machines}
        wsStatus={wsStatus}
        controlLoading={controlLoading}
        controlError={controlError}
        onControl={onControl}
      />

      {/* Ana 12 Sütunlu Responsive SCADA Yerleşimi */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* Sol Sütun (8/12): Motor A, Motor B ve Dinamik Harici IoT Kartları */}
        <div className="space-y-5 xl:col-span-8">
          {/* Motor A — Turbofan Motorları (MCH-001..MCH-003) */}
          <section aria-label="Motor A Turbofan Motorları" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md border border-sky-500/35 bg-sky-500/10 text-sky-400">
                  <Flame className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Motor A — Turbofan Motorları (NASA C-MAPSS RUL)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    PyTorch LSTM RUL Regresyonu + XGBoost TreeExplainer XAI
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                MCH-001..MCH-003
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {MOTOR_A_MACHINES.map((meta) => (
                <MachineCard
                  key={meta.machine_id}
                  meta={meta}
                  prediction={machines[meta.machine_id]}
                  history={machineHistory[meta.machine_id]}
                  isSelected={selectedMachineId === meta.machine_id}
                  onSelect={onSelectMachine}
                />
              ))}
            </div>
          </section>

          {/* Motor B — Endüstriyel Tezgahlar (MCH-004..MCH-006) */}
          <section
            aria-label="Motor B Endüstriyel Tezgahlar"
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                  <Wrench className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Motor B — Endüstriyel Tezgahlar (AI4I 2020 Arıza Teşhisi)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    XGBoost İkili Risk + 5 Sınıflı Teşhis (TWF/HDF/PWF/OSF) +
                    Maliyet Eşiği
                  </p>
                </div>
              </div>
              <span className="telemetry-num rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                MCH-004..MCH-006
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {MOTOR_B_MACHINES.map((meta) => (
                <MachineCard
                  key={meta.machine_id}
                  meta={meta}
                  prediction={machines[meta.machine_id]}
                  history={machineHistory[meta.machine_id]}
                  isSelected={selectedMachineId === meta.machine_id}
                  onSelect={onSelectMachine}
                />
              ))}
            </div>
          </section>

          {/* Dinamik Harici IoT / ESP32 Cihazları (Yalnızca canlı veri geldiğinde görünür) */}
          {externalMachines.length > 0 && (
            <section
              aria-label="Harici IoT ESP32 Cihazları"
              className="space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-md border border-purple-500/35 bg-purple-500/10 text-purple-300">
                    <Radio className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Harici IoT / ESP32 Cihazları
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      POST /api/v1/telemetry üzerinden canlı bağlanan harici
                      uç düğümler
                    </p>
                  </div>
                </div>
                <span className="telemetry-num inline-flex items-center gap-1 rounded-md border border-purple-500/35 bg-purple-500/10 px-2.5 py-1 text-[11px] font-semibold text-purple-200">
                  <Cpu className="h-3 w-3" />
                  {externalMachines.length} cihaz
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {externalMachines.map((pred) => (
                  <MachineCard
                    key={pred.machine_id}
                    meta={buildDynamicIoTMeta(pred)}
                    prediction={pred}
                    history={machineHistory[pred.machine_id]}
                    isSelected={selectedMachineId === pred.machine_id}
                    onSelect={onSelectMachine}
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Sağ Sütun (4/12): Filtrelenebilir Canlı Alarm Akışı */}
        <div className="xl:col-span-4">
          <LiveAlarmFeed
            alarms={alarms}
            availableMachineIds={availableMachineIds}
            onSelectMachine={onSelectMachine}
          />
        </div>
      </div>
    </div>
  );
}
