import type { PredictionResult } from "../types/api";
import { CostRoiPanel } from "./CostRoiPanel";
import { WhatIfSimulatorPanel } from "./WhatIfSimulatorPanel";

interface WhatIfCostTabProps {
  machines: Record<string, PredictionResult>;
  selectedMachineId: string;
}

export function WhatIfCostTab({
  machines,
  selectedMachineId,
}: WhatIfCostTabProps) {
  return (
    <div className="space-y-6">
      <WhatIfSimulatorPanel
        machines={machines}
        selectedMachineId={selectedMachineId}
      />
      <CostRoiPanel />
    </div>
  );
}
