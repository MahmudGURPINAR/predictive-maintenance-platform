/**
 * Backend Pydantic v2 (backend/schemas.py) ve ML değerlendirme raporları
 * (GET /api/v1/model-metrics) ile %100 birebir eşleşen TypeScript sözleşmeleri.
 * Tüm alan adları backend JSON yanıtlarındaki gibi snake_case tutulmuştur.
 */

// =============================================================================
// 1. Ortak Sabit Birleşim Tipleri (backend/schemas.py)
// =============================================================================

export type SourceType = "nasa_rul" | "ai4i_fault" | "iot_esp32";
export type RoutedEngine = "nasa_rul" | "ai4i_fault";
export type HealthStatus = "NORMAL" | "BAKIM PLANLA" | "ACİL MÜDAHALE";
export type HealthColor = "green" | "yellow" | "red";
export type ShapDirection = "risk_increase" | "risk_decrease";
export type RecipePriority = "DÜŞÜK" | "ORTA" | "KRİTİK";
export type FaultClass = "Normal" | "TWF" | "HDF" | "PWF" | "OSF";
export type AlarmSeverity = "warning" | "critical";
export type SimulatorAction = "start" | "pause" | "reset";
export type SimulatorSpeed = 1 | 5 | 10;
export type SimulatorState = "idle" | "running" | "paused";
export type WSEventType =
  | "snapshot"
  | "telemetry_update"
  | "alarm"
  | "simulator_status"
  | "alarms_cleared";

export type SensorMap = Record<string, number | string>;

// =============================================================================
// 2. XAI (SHAP), Bakım Reçetesi ve Canlı Tahmin Sözleşmeleri
// =============================================================================

export interface ShapContributor {
  feature: string;
  label: string;
  shap_value: number;
  abs_shap: number;
  feature_value: number | null;
  direction: ShapDirection;
}

export interface MaintenanceRecipe {
  title: string;
  priority: RecipePriority;
  summary: string;
  actions: string[];
  root_cause_sensor: string;
}

export interface PredictionResult {
  machine_id: string;
  source_type: SourceType;
  routed_engine: RoutedEngine;
  timestamp: string;
  cycle: number;
  health_score: number;
  status: HealthStatus;
  color: HealthColor;
  predicted_rul: number | null;
  failure_probability: number | null;
  fault_class: FaultClass | null;
  optimal_threshold: number | null;
  top_shap: ShapContributor[];
  recipe: MaintenanceRecipe;
  sensors: SensorMap;
  alarm_triggered: boolean;
  alarm_id: number | null;
  inference_ms: number;
}

// =============================================================================
// 3. What-If Analizi Sözleşmeleri (POST /api/v1/what-if)
// =============================================================================

export interface WhatIfRequest {
  source_type: SourceType;
  sensors: SensorMap;
  machine_id?: string;
  cycle?: number;
}

export interface WhatIfResponse extends PredictionResult {
  persisted: false;
}

// =============================================================================
// 4. Dinamik Maliyet/ROI Simülasyonu Sözleşmeleri (POST /api/v1/cost-simulation)
// =============================================================================

export interface CostSimulationRequest {
  fn_cost: number;
  fp_cost: number;
}

export interface CostCurvePoint {
  threshold: number;
  total_cost: number;
  fn: number;
  fp: number;
  tp: number;
  tn: number;
  recall: number;
  precision: number;
  f1: number;
}

export interface CostSimulationResponse {
  fn_cost: number;
  fp_cost: number;
  optimal_threshold: number;
  optimal_cost: number;
  optimal_fn: number;
  optimal_fp: number;
  optimal_f1: number;
  optimal_recall: number;
  optimal_precision: number;
  baseline_threshold: number;
  baseline_cost: number;
  baseline_fn: number;
  baseline_fp: number;
  baseline_f1: number;
  baseline_recall: number;
  baseline_precision: number;
  savings_amount: number;
  savings_pct: number;
  curve: CostCurvePoint[];
}

// =============================================================================
// 5. Kalıcı SQLite Alarm Sözleşmeleri (GET /api/v1/alarms)
// =============================================================================

export interface AlarmOut {
  id: number;
  machine_id: string;
  source_type: SourceType;
  timestamp: string;
  cycle: number;
  previous_status: HealthStatus | null;
  status: HealthStatus;
  severity: AlarmSeverity;
  health_score: number;
  predicted_rul: number | null;
  failure_probability: number | null;
  fault_class: FaultClass | null;
  root_cause_sensor: string;
  recipe_title: string;
  message: string;
}

export interface AlarmsResponse {
  total: number;
  limit: number;
  offset: number;
  items: AlarmOut[];
}

export interface ClearAlarmsResponse {
  status: "ok";
  deleted_count: number;
}

// =============================================================================
// 6. Simülatör Kontrolü, Filo Anlık Görüntüsü, Geçmiş Telemetri & Sağlık
// =============================================================================

export interface SimulatorControlRequest {
  action: SimulatorAction;
  speed?: SimulatorSpeed;
}

export interface SimulatorStatusResponse {
  state: SimulatorState;
  speed: SimulatorSpeed;
  controller_attached: boolean;
  active_machines: number;
  message: string;
}

export interface FleetSnapshotResponse {
  timestamp: string;
  machine_count: number;
  machines: Record<string, PredictionResult>;
}

export interface TelemetryRecentItem {
  id: number;
  machine_id: string;
  source_type: SourceType;
  routed_engine: RoutedEngine;
  timestamp: string;
  cycle: number;
  health_score: number;
  status: HealthStatus;
  color: HealthColor;
  predicted_rul: number | null;
  failure_probability: number | null;
  fault_class: FaultClass | null;
  sensors: SensorMap;
  top_shap: ShapContributor[];
  recipe_title: string;
  inference_ms: number;
}

export interface TelemetryRecentResponse {
  count: number;
  items: TelemetryRecentItem[];
}

export interface HealthCheckResponse {
  status: "ok";
  models_loaded: boolean;
  nasa_model: string;
  ai4i_binary_model: string;
  ai4i_multiclass_model: string;
  database_ready: boolean;
  ws_connections: number;
  simulator_state: SimulatorState;
}

// =============================================================================
// 7. WebSocket Canlı Akış Zarfı (WS /ws/live)
// =============================================================================

export interface WSSnapshotPayload {
  fleet: FleetSnapshotResponse;
  recent_alarms: AlarmsResponse;
  simulator: SimulatorStatusResponse;
}

export type WSLiveMessage =
  | {
      event: "snapshot";
      timestamp: string;
      payload: WSSnapshotPayload;
    }
  | {
      event: "telemetry_update";
      timestamp: string;
      payload: PredictionResult;
    }
  | {
      event: "alarm";
      timestamp: string;
      payload: AlarmOut;
    }
  | {
      event: "simulator_status";
      timestamp: string;
      payload: SimulatorStatusResponse;
    }
  | {
      event: "alarms_cleared";
      type?: "alarms_cleared";
      deleted_count?: number;
      timestamp?: string;
    }
  | {
      type: "alarms_cleared";
      event?: never;
      deleted_count?: number;
      timestamp?: string;
    }
  | {
      event: "pong";
      timestamp: string;
    };

// =============================================================================
// 8. Model Laboratuvarı Rapor Sözleşmeleri (GET /api/v1/model-metrics)
// =============================================================================

export interface FeatureImportanceItem {
  feature: string;
  label: string;
  importance: number;
}

export interface NasaSplitMetrics {
  rmse: number;
  r2: number;
  nasa_score: number;
  mae: number;
  n_samples: number;
}

export interface NasaModelEntry {
  display_name: string;
  model_family: "tree" | "deep_learning";
  val_metrics: NasaSplitMetrics;
  test_metrics: NasaSplitMetrics;
  train_time_sec: number;
}

export interface NasaRulMetricsReport {
  best_model: string;
  best_tree_model: string;
  selection_metric: string;
  rul_cap: number;
  seq_len: number;
  n_features: number;
  train_units_count: number;
  val_units_count: number;
  test_units_count: number;
  torch_device: string;
  models: Record<string, NasaModelEntry>;
  feature_importance: FeatureImportanceItem[];
}

export interface Ai4iBinaryEvalMetrics {
  threshold: number;
  f1: number;
  recall: number;
  precision: number;
  roc_auc: number;
  pr_auc: number;
  confusion_matrix: number[][];
  tn: number;
  fp: number;
  fn: number;
  tp: number;
  test_cost?: number;
  test_savings_amount?: number;
  test_savings_pct?: number;
}

export interface Ai4iBinaryComparisonItem {
  model_key: string;
  display_name: string;
  model_family: string;
  imbalance_strategy: string;
  val_metrics: Ai4iBinaryEvalMetrics;
  val_optimal_threshold: number;
  val_optimal_cost: number;
  train_time_sec: number;
}

export interface Ai4iMulticlassComparisonItem {
  model_key: string;
  display_name: string;
  val_macro_f1: number;
  val_weighted_f1: number;
  val_macro_recall: number;
  val_accuracy: number;
  train_time_sec: number;
}

export interface Ai4iPerClassMetric {
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export interface Ai4iMulticlassTestMetrics {
  macro_f1: number;
  weighted_f1: number;
  macro_recall: number;
  accuracy: number;
  class_names: FaultClass[];
  confusion_matrix: number[][];
  per_class: Record<FaultClass, Ai4iPerClassMetric>;
}

export interface Ai4iFaultMetricsReport {
  best_binary_model: string;
  best_binary_strategy: string;
  best_multiclass_model: string;
  selection_metric_binary: string;
  selection_metric_multiclass: string;
  optimal_threshold: number;
  n_features: number;
  split_counts: {
    train: number;
    val: number;
    test: number;
  };
  binary_comparison: Ai4iBinaryComparisonItem[];
  binary_test_metrics_default_050: Ai4iBinaryEvalMetrics;
  binary_test_metrics_optimal: Ai4iBinaryEvalMetrics;
  multiclass_comparison: Ai4iMulticlassComparisonItem[];
  multiclass_test_metrics: Ai4iMulticlassTestMetrics;
  feature_importance: FeatureImportanceItem[];
}

export interface BinaryConfusionMatrixReport {
  threshold: number;
  labels: string[];
  matrix: number[][];
}

export interface MulticlassConfusionMatrixReport {
  labels: FaultClass[];
  matrix: number[][];
}

export interface ConfusionMatricesReport {
  binary_default_050: BinaryConfusionMatrixReport;
  binary_optimal: BinaryConfusionMatrixReport;
  multiclass_5: MulticlassConfusionMatrixReport;
}

export interface CostCurveSummaryReport {
  model_name?: string;
  fn_cost: number;
  fp_cost: number;
  optimal_threshold: number;
  optimal_cost: number;
  baseline_threshold: number;
  baseline_cost: number;
  savings_amount: number;
  savings_pct: number;
  curve: CostCurvePoint[];
  validation_sample_count: number;
}

export interface ModelMetricsResponse {
  nasa_rul: NasaRulMetricsReport;
  ai4i_fault: Ai4iFaultMetricsReport;
  confusion_matrices: ConfusionMatricesReport;
  cost_curve: CostCurveSummaryReport;
}
