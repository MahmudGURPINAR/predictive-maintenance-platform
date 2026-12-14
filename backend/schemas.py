"""Pydantic v2 REST and WebSocket data contracts for Stage 2-4 Backend/Frontend.

Single source of truth for telemetry ingestion (NASA C-MAPSS, AI4I 2020, and
hardware-agnostic ESP32/IoT devices), dual-engine prediction results, real-time
SHAP XAI contributors, rule-based Turkish maintenance recipes, What-If analysis,
dynamic FN/FP cost simulation, persistent SQLite alarms, fleet snapshots,
simulator control, and live WebSocket messages.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# =============================================================================
# Shared Type Constants
# =============================================================================

SourceType = Literal["nasa_rul", "ai4i_fault", "iot_esp32"]
RoutedEngine = Literal["nasa_rul", "ai4i_fault"]
HealthStatus = Literal["NORMAL", "BAKIM PLANLA", "ACİL MÜDAHALE"]
HealthColor = Literal["green", "yellow", "red"]
ShapDirection = Literal["risk_increase", "risk_decrease"]
RecipePriority = Literal["DÜŞÜK", "ORTA", "KRİTİK"]
FaultClass = Literal["Normal", "TWF", "HDF", "PWF", "OSF"]
AlarmSeverity = Literal["warning", "critical"]
SimulatorAction = Literal["start", "pause", "reset"]
SimulatorSpeed = Literal[1, 5, 10]
SimulatorState = Literal["idle", "running", "paused"]
WSEventType = Literal["snapshot", "telemetry_update", "alarm", "simulator_status"]

_NON_FINITE_STRINGS: frozenset[str] = frozenset(
    {
        "nan",
        "+nan",
        "-nan",
        "inf",
        "+inf",
        "-inf",
        "infinity",
        "+infinity",
        "-infinity",
    }
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _validate_non_empty_text(value: str, field_name: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError(f"{field_name} cannot be empty or whitespace-only.")
    return stripped


def _validate_sensors_payload(
    value: Any,
) -> dict[str, float | int | str]:
    if not isinstance(value, dict):
        raise ValueError("sensors must be a JSON object/dictionary.")
    if not value:
        raise ValueError("sensors dictionary cannot be empty.")

    validated: dict[str, float | int | str] = {}
    for raw_key, raw_val in value.items():
        if not isinstance(raw_key, str) or not raw_key.strip():
            raise ValueError("Sensor key must be a non-empty string.")
        key = raw_key.strip()

        if isinstance(raw_val, bool):
            raise ValueError(f"Sensor '{key}' cannot be a boolean value.")
        if isinstance(raw_val, (int, float)):
            if not math.isfinite(float(raw_val)):
                raise ValueError(
                    f"Sensor '{key}' contains non-finite numeric value: {raw_val!r}."
                )
            validated[key] = raw_val
        elif isinstance(raw_val, str):
            stripped = raw_val.strip()
            if not stripped:
                raise ValueError(f"Sensor '{key}' string value cannot be empty.")
            if stripped.lower() in _NON_FINITE_STRINGS:
                raise ValueError(
                    f"Sensor '{key}' contains non-finite string value: {raw_val!r}."
                )
            validated[key] = stripped
        else:
            raise ValueError(
                f"Sensor '{key}' has unsupported value type: {type(raw_val).__name__}."
            )

    return validated


class _StrictBaseModel(BaseModel):
    """Base Pydantic v2 model forbidding NaN/Inf on float fields."""

    model_config = ConfigDict(allow_inf_nan=False)


# =============================================================================
# 1. Telemetry Ingestion Contract
# =============================================================================


class TelemetryIn(_StrictBaseModel):
    """Hardware-agnostic telemetry payload for POST /api/v1/telemetry."""

    machine_id: str = Field(..., min_length=1, max_length=64)
    source_type: SourceType
    timestamp: datetime = Field(default_factory=_utc_now)
    cycle: int = Field(..., ge=0)
    sensors: dict[str, float | int | str]

    @field_validator("machine_id")
    @classmethod
    def _check_machine_id(cls, value: str) -> str:
        return _validate_non_empty_text(value, "machine_id")

    @field_validator("sensors", mode="before")
    @classmethod
    def _check_sensors(cls, value: Any) -> dict[str, float | int | str]:
        return _validate_sensors_payload(value)


# =============================================================================
# 2. XAI (SHAP) and Maintenance Recipe Contracts
# =============================================================================


class ShapContributor(_StrictBaseModel):
    """Single top-K SHAP feature contribution (matches ml.utils.metrics contract)."""

    feature: str = Field(..., min_length=1)
    label: str = Field(..., min_length=1)
    shap_value: float
    abs_shap: float = Field(..., ge=0.0)
    feature_value: float | None = None
    direction: ShapDirection


class MaintenanceRecipe(_StrictBaseModel):
    """Rule-based Turkish maintenance recommendation derived from diagnosis + SHAP."""

    title: str = Field(..., min_length=1)
    priority: RecipePriority
    summary: str = Field(..., min_length=1)
    actions: list[str] = Field(..., min_length=1)
    root_cause_sensor: str = Field(..., min_length=1)


# =============================================================================
# 3. Live Prediction & Decision Output Contract
# =============================================================================


class PredictionResult(_StrictBaseModel):
    """Unified dual-engine inference, health scoring, XAI, and recipe output."""

    machine_id: str = Field(..., min_length=1, max_length=64)
    source_type: SourceType
    routed_engine: RoutedEngine
    timestamp: datetime
    cycle: int = Field(..., ge=0)
    health_score: float = Field(..., ge=0.0, le=100.0)
    status: HealthStatus
    color: HealthColor
    predicted_rul: float | None = Field(default=None, ge=0.0, le=125.0)
    failure_probability: float | None = Field(default=None, ge=0.0, le=1.0)
    fault_class: FaultClass | None = None
    optimal_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    top_shap: list[ShapContributor] = Field(..., max_length=5)
    recipe: MaintenanceRecipe
    sensors: dict[str, float | int | str]
    alarm_triggered: bool = False
    alarm_id: int | None = None
    inference_ms: float = Field(..., ge=0.0)

    @field_validator("machine_id")
    @classmethod
    def _check_machine_id(cls, value: str) -> str:
        return _validate_non_empty_text(value, "machine_id")

    @field_validator("sensors", mode="before")
    @classmethod
    def _check_sensors(cls, value: Any) -> dict[str, float | int | str]:
        return _validate_sensors_payload(value)


# =============================================================================
# 4. What-If Analysis Contracts (Non-Persistent)
# =============================================================================


class WhatIfRequest(_StrictBaseModel):
    """Interactive sensor simulation input for POST /api/v1/what-if."""

    source_type: SourceType
    sensors: dict[str, float | int | str]
    machine_id: str = Field(default="WHAT-IF", min_length=1, max_length=64)
    cycle: int = Field(default=1, ge=0)

    @field_validator("machine_id")
    @classmethod
    def _check_machine_id(cls, value: str) -> str:
        return _validate_non_empty_text(value, "machine_id")

    @field_validator("sensors", mode="before")
    @classmethod
    def _check_sensors(cls, value: Any) -> dict[str, float | int | str]:
        return _validate_sensors_payload(value)


class WhatIfResponse(PredictionResult):
    """Non-persistent What-If response sharing all PredictionResult fields."""

    persisted: Literal[False] = False


# =============================================================================
# 5. Dynamic Cost-Sensitive Threshold Simulation Contracts
# =============================================================================


class CostSimulationRequest(_StrictBaseModel):
    """Dynamic FN/FP cost parameters for POST /api/v1/cost-simulation."""

    fn_cost: float = Field(default=50000.0, gt=0.0, le=1e9)
    fp_cost: float = Field(default=1500.0, ge=0.0, le=1e9)


class CostCurvePoint(_StrictBaseModel):
    """Single probability threshold point on the cost optimization curve."""

    threshold: float = Field(..., ge=0.0, le=1.0)
    total_cost: float = Field(..., ge=0.0)
    fn: int = Field(..., ge=0)
    fp: int = Field(..., ge=0)
    tp: int = Field(..., ge=0)
    tn: int = Field(..., ge=0)
    recall: float = Field(..., ge=0.0, le=1.0)
    precision: float = Field(..., ge=0.0, le=1.0)
    f1: float = Field(..., ge=0.0, le=1.0)


class CostSimulationResponse(_StrictBaseModel):
    """Optimal vs baseline (0.50) cost comparison and full threshold curve."""

    fn_cost: float = Field(..., gt=0.0)
    fp_cost: float = Field(..., ge=0.0)
    optimal_threshold: float = Field(..., ge=0.0, le=1.0)
    optimal_cost: float = Field(..., ge=0.0)
    optimal_fn: int = Field(..., ge=0)
    optimal_fp: int = Field(..., ge=0)
    optimal_f1: float = Field(..., ge=0.0, le=1.0)
    optimal_recall: float = Field(..., ge=0.0, le=1.0)
    optimal_precision: float = Field(..., ge=0.0, le=1.0)
    baseline_threshold: float = Field(..., ge=0.0, le=1.0)
    baseline_cost: float = Field(..., ge=0.0)
    baseline_fn: int = Field(..., ge=0)
    baseline_fp: int = Field(..., ge=0)
    baseline_f1: float = Field(..., ge=0.0, le=1.0)
    baseline_recall: float = Field(..., ge=0.0, le=1.0)
    baseline_precision: float = Field(..., ge=0.0, le=1.0)
    savings_amount: float
    savings_pct: float
    curve: list[CostCurvePoint] = Field(..., min_length=1)


# =============================================================================
# 6. Persistent Alarm History Contracts
# =============================================================================


class AlarmOut(_StrictBaseModel):
    """Serialized SQLite alarm record (SQLAlchemy ORM compatible)."""

    model_config = ConfigDict(from_attributes=True, allow_inf_nan=False)

    id: int
    machine_id: str = Field(..., min_length=1, max_length=64)
    source_type: SourceType
    timestamp: datetime
    cycle: int = Field(..., ge=0)
    previous_status: HealthStatus | None = None
    status: HealthStatus
    severity: AlarmSeverity
    health_score: float = Field(..., ge=0.0, le=100.0)
    predicted_rul: float | None = Field(default=None, ge=0.0, le=125.0)
    failure_probability: float | None = Field(default=None, ge=0.0, le=1.0)
    fault_class: FaultClass | None = None
    root_cause_sensor: str = Field(..., min_length=1)
    recipe_title: str = Field(..., min_length=1)
    message: str = Field(..., min_length=1)


class AlarmsResponse(_StrictBaseModel):
    """Paginated response for GET /api/v1/alarms."""

    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1)
    offset: int = Field(..., ge=0)
    items: list[AlarmOut]


# =============================================================================
# 7. Simulator Control, Fleet Snapshot, WebSocket & Health Check Contracts
# =============================================================================


class SimulatorControlRequest(_StrictBaseModel):
    """Command payload for POST /api/v1/simulator/control."""

    action: SimulatorAction
    speed: SimulatorSpeed | None = None


class SimulatorStatusResponse(_StrictBaseModel):
    """Current status returned by simulator control/status endpoints."""

    state: SimulatorState
    speed: SimulatorSpeed
    controller_attached: bool
    active_machines: int = Field(..., ge=0)
    message: str = Field(..., min_length=1)


class FleetSnapshotResponse(_StrictBaseModel):
    """In-memory snapshot of latest machine predictions across the fleet."""

    timestamp: datetime
    machine_count: int = Field(..., ge=0)
    machines: dict[str, PredictionResult]


class WSLiveMessage(_StrictBaseModel):
    """Typed envelope pushed over WS /ws/live."""

    event: WSEventType
    timestamp: datetime = Field(default_factory=_utc_now)
    payload: dict[str, Any]


class HealthCheckResponse(_StrictBaseModel):
    """Backend readiness and loaded-model status for GET /health."""

    status: Literal["ok"] = "ok"
    models_loaded: bool
    nasa_model: str = Field(..., min_length=1)
    ai4i_binary_model: str = Field(..., min_length=1)
    ai4i_multiclass_model: str = Field(..., min_length=1)
    database_ready: bool
    ws_connections: int = Field(..., ge=0)
    simulator_state: SimulatorState


__all__ = [
    "AlarmOut",
    "AlarmSeverity",
    "AlarmsResponse",
    "CostCurvePoint",
    "CostSimulationRequest",
    "CostSimulationResponse",
    "FaultClass",
    "FleetSnapshotResponse",
    "HealthCheckResponse",
    "HealthColor",
    "HealthStatus",
    "MaintenanceRecipe",
    "PredictionResult",
    "RecipePriority",
    "RoutedEngine",
    "ShapContributor",
    "ShapDirection",
    "SimulatorAction",
    "SimulatorControlRequest",
    "SimulatorSpeed",
    "SimulatorState",
    "SimulatorStatusResponse",
    "SourceType",
    "TelemetryIn",
    "WSEventType",
    "WSLiveMessage",
    "WhatIfRequest",
    "WhatIfResponse",
]
