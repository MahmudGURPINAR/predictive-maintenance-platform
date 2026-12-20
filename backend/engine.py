"""Dual-engine real-time decision, TreeExplainer XAI, and Turkish recipe engine.

Loads trained ML models, scalers, TreeExplainers, metadata, and JSON
reports strictly read-only at initialization time. Supports NASA C-MAPSS RUL
(Motor A: PyTorch LSTM + XGBoost TreeExplainer), AI4I 2020 dual-task fault
diagnosis (Motor B: XGBoost weighted binary + 5-class + TreeExplainer), and
hardware-agnostic ESP32/IoT routing without any mock data or DB side effects.
"""

from __future__ import annotations

import copy
import json
import math
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import shap

from backend.schemas import (
    AlarmSeverity,
    CostCurvePoint,
    CostSimulationRequest,
    CostSimulationResponse,
    FaultClass,
    FleetSnapshotResponse,
    HealthColor,
    HealthStatus,
    MaintenanceRecipe,
    PredictionResult,
    RecipePriority,
    RoutedEngine,
    ShapContributor,
    SourceType,
    TelemetryIn,
    WhatIfRequest,
    WhatIfResponse,
)
from ml.utils.features import (
    AI4I_CLASS_NAMES,
    AI4I_FEATURE_COLS,
    AI4I_FEATURE_LABELS,
    AI4I_RAW_TO_CANONICAL,
    NASA_ROLLING_WINDOWS,
    NASA_RUL_CAP,
    NASA_SENSOR_LABELS,
    add_nasa_rolling_features,
    build_nasa_sequences,
    engineer_ai4i_features,
)
from ml.utils.lstm_model import load_nasa_lstm_checkpoint, predict_nasa_lstm
from ml.utils.metrics import (
    compute_cost_curve,
    extract_top_shap_contributors,
    normalize_shap_values,
)

DEFAULT_PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent

_NASA_FEATURE_SUFFIX_LABELS: tuple[tuple[str, str], ...] = (
    ("_roll_mean_5", " (5 Döngü Ort.)"),
    ("_roll_std_5", " (5 Döngü Std.)"),
    ("_roll_mean_20", " (20 Döngü Ort.)"),
    ("_roll_std_20", " (20 Döngü Std.)"),
    ("_delta_1", " (Anlık Değişim Δ1)"),
    ("_trend_20", " (20 Döngü Trend)"),
)


# =============================================================================
# Data Structures & Deterministic Scoring / Labeling Utilities
# =============================================================================


@dataclass(frozen=True, slots=True)
class AlarmTransition:
    """Warning/critical state-transition alarm decision produced by the engine."""

    previous_status: HealthStatus | None
    severity: AlarmSeverity
    message: str


@dataclass(slots=True)
class _MachineRuntimeState:
    last_status: HealthStatus | None = None
    last_fault_class: FaultClass | None = None


def classify_health_score(health_score: float) -> tuple[HealthStatus, HealthColor]:
    """Map unified 0-100 health score to SCADA status band and color."""
    if not math.isfinite(health_score):
        raise ValueError(f"health_score must be finite, got {health_score!r}.")
    score = float(np.clip(health_score, 0.0, 100.0))
    if score >= 75.0:
        return ("NORMAL", "green")
    if score >= 40.0:
        return ("BAKIM PLANLA", "yellow")
    return ("ACİL MÜDAHALE", "red")


def compute_nasa_health_score(
    predicted_rul: float,
    rul_cap: float = float(NASA_RUL_CAP),
) -> float:
    """Convert NASA remaining useful life [0, rul_cap] into 0-100 health score."""
    if not math.isfinite(predicted_rul):
        raise ValueError(f"predicted_rul must be finite, got {predicted_rul!r}.")
    if not math.isfinite(rul_cap) or rul_cap <= 0.0:
        raise ValueError(f"rul_cap must be positive and finite, got {rul_cap!r}.")
    score = float(np.clip((float(predicted_rul) / float(rul_cap)) * 100.0, 0.0, 100.0))
    return round(score, 2)


def compute_ai4i_health_score(
    failure_prob: float,
    optimal_threshold: float = 0.09,
) -> float:
    """Convert AI4I failure probability into threshold-aligned 0-100 health score.

    Piecewise-linear, strictly monotonic mapping aligned with cost-optimal threshold:
      - p < t_opt:        [75.0, 100.0] -> NORMAL (green)
      - t_opt <= p < 0.5: [40.0, 74.9]  -> BAKIM PLANLA (yellow)
      - p >= 0.50:        [0.0, 39.9]   -> ACİL MÜDAHALE (red)
    """
    if not math.isfinite(failure_prob):
        raise ValueError(f"failure_prob must be finite, got {failure_prob!r}.")
    t_opt = float(optimal_threshold)
    if not (0.0 < t_opt < 0.50):
        raise ValueError(
            f"optimal_threshold must be in (0.0, 0.50), got {optimal_threshold!r}."
        )

    p = float(np.clip(failure_prob, 0.0, 1.0))
    if p < t_opt:
        score = 100.0 - (p / t_opt) * 25.0
    elif p < 0.50:
        score = 74.9 - ((p - t_opt) / (0.50 - t_opt)) * 34.9
    else:
        score = 39.9 * (1.0 - (p - 0.50) / 0.50)

    return round(float(np.clip(score, 0.0, 100.0)), 2)


def build_nasa_feature_label_map(feature_columns: list[str]) -> dict[str, str]:
    """Generate human-readable Turkish labels for all 107 NASA engineered features."""
    label_map: dict[str, str] = {}
    for feat in feature_columns:
        matched = False
        for suffix, tr_suffix in _NASA_FEATURE_SUFFIX_LABELS:
            if feat.endswith(suffix):
                base_col = feat[: -len(suffix)]
                base_label = NASA_SENSOR_LABELS.get(base_col, base_col)
                label_map[feat] = f"{base_label}{tr_suffix}"
                matched = True
                break
        if not matched:
            label_map[feat] = NASA_SENSOR_LABELS.get(feat, feat)
    return label_map


def _resolve_root_cause(
    top_shap: list[ShapContributor],
) -> tuple[str, str]:
    """Return (root_feature_name, root_label) prioritizing risk_increase SHAP."""
    for item in top_shap:
        if item.direction == "risk_increase":
            return (item.feature, item.label)
    if top_shap:
        return (top_shap[0].feature, top_shap[0].label)
    return ("general", "Genel Sensör Profili")


def _status_to_priority(status: HealthStatus) -> RecipePriority:
    if status == "ACİL MÜDAHALE":
        return "KRİTİK"
    if status == "BAKIM PLANLA":
        return "ORTA"
    return "DÜŞÜK"


def _nasa_sensor_family_actions(base_sensor: str, status: HealthStatus) -> list[str]:
    if base_sensor in {"s2", "s3", "s4"}:
        return [
            "Kompresör ve LPT çıkış sıcaklığı (T24/T30/T50) kanallarında termal sapma ve boroskopik muayene gerçekleştir.",
            "Yanma odası yakıt nozüllerini ve sıcaklık termokupl kalibrasyonlarını kontrol et.",
            "Sıcak gaz yolu aşınmasına karşı termal yük profilini düşür."
            if status != "NORMAL"
            else "Termal sıcaklık trendlerini bir sonraki döngü penceresinde izlemeye devam et.",
        ]
    if base_sensor in {"s6", "s7", "s11", "s12"}:
        return [
            "Yüksek basınç kompresörü (P30/Ps30) basınç kaçaklarını ve sızdırmazlık contalarını kontrol et.",
            "Yakıt akışı / statik basınç oranını (phi) ve yakıt ölçüm valfini kalibre et.",
            "Kompresör kademe kanatlarında kirlenme veya aşınma temizliği planla.",
        ]
    if base_sensor in {"s8", "s9", "s13", "s14"}:
        return [
            "Fan ve çekirdek şaft hızlarında (Nf/Nc/NRf/NRc) senkronizasyon ve titreşim spektrum analizi yap.",
            "Ana şaft rulman boşluklarını, yağlama basıncını ve rotor balansını kontrol et.",
            "Hız kontrol regülatöründeki sapma loglarını incele.",
        ]
    if base_sensor in {"s15", "s17"}:
        return [
            "Bypass oranı (BPR) ve hava çekiş valfi (htBleed) aktüatör konumlarını doğrula.",
            "Bypass kanalı akış direncini ve bleed hattı sızdırmazlığını kontrol et.",
            "Hava çekiş entalpisi sapmasını nominal referans değerleriyle karşılaştır.",
        ]
    if base_sensor in {"s20", "s21"}:
        return [
            "HPT ve LPT soğutma havası (W31/W32) besleme kanallarında tıkanıklık kontrolü yap.",
            "Türbin kanat soğutma basıncını ve sızdırmazlık keçe durumunu incele.",
            "Yüksek termal yorulma riskine karşı soğutma debisi trendini yakından izle.",
        ]
    return [
        "Çalışma rejimi (op1/op2) ve temel türbin sensör kalibrasyonlarını doğrula.",
        "Motor genel titreşim ve yağ metal parçacık dedektörü (chip detector) kontrolü yap.",
    ]


def generate_maintenance_recipe(
    routed_engine: RoutedEngine,
    status: HealthStatus,
    top_shap: list[ShapContributor],
    predicted_rul: float | None = None,
    failure_probability: float | None = None,
    fault_class: FaultClass | None = None,
) -> MaintenanceRecipe:
    """Generate rule-based Turkish maintenance recipe from diagnosis + top SHAP."""
    priority = _status_to_priority(status)
    root_feature, root_label = _resolve_root_cause(top_shap)

    if routed_engine == "ai4i_fault":
        prob_pct = (
            f"%{failure_probability * 100.0:.1f}"
            if failure_probability is not None
            else "bilinmiyor"
        )
        cls: FaultClass = fault_class if fault_class is not None else "Normal"

        if cls == "TWF":
            title = (
                "ACİL: Takım Aşınması Arızası (TWF) — Kesici Takım Değişimi"
                if priority == "KRİTİK"
                else "Takım Aşınması Riski (TWF) — Planlı Takım Değişimi"
            )
            summary = (
                f"Arıza olasılığı {prob_pct} ve teşhis sınıfı TWF (Takım Aşınması). "
                f"En baskın kök neden faktörü: {root_label}."
            )
            actions = [
                "Kesici takımı/uç plaketini en kısa güvenli duruşta yenisiyle değiştir ve takım ömrü sayacını sıfırla.",
                "İş parçası yüzey pürüzlülüğünü ve boyut toleranslarını kalite kontrol ile doğrula.",
                "Takım aşınma hızını düşürmek için kesme hızı ve ilerleme parametrelerini optimize et.",
            ]
            return MaintenanceRecipe(
                title=title,
                priority=priority,
                summary=summary,
                actions=actions,
                root_cause_sensor=root_label,
            )

        if cls == "HDF":
            title = (
                "ACİL: Isı Yayılımı Arızası (HDF) — Termal ve Soğutma Müdahalesi"
                if priority == "KRİTİK"
                else "Isı Yayılımı Riski (HDF) — Soğutma Sistemi Kontrolü"
            )
            summary = (
                f"Arıza olasılığı {prob_pct} ve teşhis sınıfı HDF (Isı Yayılımı). "
                f"Proses-ortam sıcaklık farkı ve düşük devir kaynaklı termal birikim tespit edildi; "
                f"baskın faktör: {root_label}."
            )
            actions = [
                "Soğutma sıvısı debisini, pompa basıncını ve eşanjör/fan hava akışını derhal kontrol et.",
                "Proses-hava sıcaklık farkını (temp_diff) güvenli çalışma aralığına (> 8.6 K) çekmek için termal yükü düşür.",
                "İş mili soğutma kanallarında tıkanıklık kontrolü yap ve düşük devir/yüksek ısı rejiminden çık.",
            ]
            return MaintenanceRecipe(
                title=title,
                priority=priority,
                summary=summary,
                actions=actions,
                root_cause_sensor=root_label,
            )

        if cls == "PWF":
            title = (
                "ACİL: Güç Arızası (PWF) — Tork/Devir ve Sürücü Koruması"
                if priority == "KRİTİK"
                else "Güç Sınırı Riski (PWF) — Mekanik Güç Optimizasyonu"
            )
            summary = (
                f"Arıza olasılığı {prob_pct} ve teşhis sınıfı PWF (Güç Sınırı İhlali). "
                f"Tork × RPM mekanik gücü nominal zarf dışına yaklaştı/çıktı; baskın faktör: {root_label}."
            )
            actions = [
                "İş mili tork ve devir ayarlarını nominal mekanik güç aralığına (3500–9000 W) geri çek.",
                "Frekans sürücüsü (VFD) akım limitlerini, motor sargı sıcaklığını ve şebeke beslemesini kontrol et.",
                "Mekanik sıkışma, yanlış paso derinliği veya aşırı kesme yükünü gider.",
            ]
            return MaintenanceRecipe(
                title=title,
                priority=priority,
                summary=summary,
                actions=actions,
                root_cause_sensor=root_label,
            )

        if cls == "OSF":
            title = (
                "ACİL: Aşırı Zorlanma Arızası (OSF) — Tezgahı Kontrollü Durdur"
                if priority == "KRİTİK"
                else "Aşırı Zorlanma Riski (OSF) — Aşınma-Tork Yükü Azaltma"
            )
            summary = (
                f"Arıza olasılığı {prob_pct} ve teşhis sınıfı OSF (Aşırı Zorlanma). "
                f"Takım aşınması × tork çarpımı kritik mekanik sınırı aşıyor; baskın faktör: {root_label}."
            )
            actions = [
                "Tezgahı kontrollü biçimde durdur, aşınmış kesici takımı derhal değiştir ve sıkma torkunu kontrol et.",
                "Aşınma-tork yükünü (wear_torque) azaltmak için talaş derinliğini ve ilerleme hızını düşür.",
                "İş mili rulmanlarını ve aktarma organlarını aşırı zorlanma hasarına karşı muayene et.",
            ]
            return MaintenanceRecipe(
                title=title,
                priority=priority,
                summary=summary,
                actions=actions,
                root_cause_sensor=root_label,
            )

        # cls == "Normal"
        if status == "NORMAL":
            return MaintenanceRecipe(
                title="Normal Çalışma — Rutin İzleme",
                priority="DÜŞÜK",
                summary=(
                    f"Tezgah sağlıklı çalışma zarfında (arıza olasılığı {prob_pct}, sınıf: Normal). "
                    f"En etkili sensör faktörü: {root_label}."
                ),
                actions=[
                    "Planlı üretim akışına devam et ve sensör trendlerini SCADA ekranından izle.",
                    f"Rutin vardiya kontrolünde '{root_label}' parametresinin kararlılığını teyit et.",
                ],
                root_cause_sensor=root_label,
            )

        # Elevated failure_probability despite argmax multiclass == Normal
        if root_feature in {"tool_wear", "wear_torque"}:
            preventive_actions = [
                "Yükselen takım aşınması ve tork yüküne karşı kesici uç muayenesi planla.",
                "Kesme kuvvetini azaltmak için ilerleme hızını kademeli düşür ve takım değişimine hazırlan.",
                "Soğutma/yağlama akışını kontrol ederek erken takım kırılmasını önle.",
            ]
        elif root_feature in {"temp_diff", "process_temp", "air_temp"}:
            preventive_actions = [
                "Proses ve ortam sıcaklık sensörlerini ile soğutma sistemi performansını kontrol et.",
                "Isı birikimini önlemek için soğutma sıvısı debisini artır ve havalandırma filtrelerini temizle.",
                "Termal denge normale dönene kadar kesintisiz ağır yük döngülerini sınırla.",
            ]
        elif root_feature in {"torque", "rpm", "mech_power"}:
            preventive_actions = [
                "Tork ve dönüş hızı profilini nominal mekanik güç limitleri içinde kalacak şekilde ayarla.",
                "İş mili rulmanları, kayış/kaplin ve sürücü akım değerlerinde anormallik kontrolü yap.",
                "Ağır talaş kaldırma operasyonunda paso derinliğini düşür.",
            ]
        else:
            preventive_actions = [
                f"Yükselen arıza olasılığına karşı '{root_label}' parametresini yerinde doğrula.",
                "Planlı bakım penceresi açarak mekanik, termal ve takım aşınma kontrollerini tamamla.",
                "Arıza olasılığı eşik altında kalana kadar makineyi yakın gözetimde çalıştır.",
            ]

        title = (
            "ACİL: Yüksek Arıza Olasılığı — Acil Önleyici Müdahale"
            if status == "ACİL MÜDAHALE"
            else "Önleyici Bakım Planla — Erken Arıza Sinyali"
        )
        return MaintenanceRecipe(
            title=title,
            priority=priority,
            summary=(
                f"Maliyet-optimal eşik aşıldı (arıza olasılığı {prob_pct}). "
                f"Belirgin kök neden sinyali: {root_label}."
            ),
            actions=preventive_actions,
            root_cause_sensor=root_label,
        )

    # Motor A: NASA Turbine RUL
    rul_text = (
        f"{predicted_rul:.1f} döngü" if predicted_rul is not None else "bilinmiyor"
    )
    base_sensor = root_feature.split("_")[0]
    family_actions = _nasa_sensor_family_actions(base_sensor, status)

    if status == "NORMAL":
        return MaintenanceRecipe(
            title="Normal Türbin Operasyonu — Rutin İzleme",
            priority="DÜŞÜK",
            summary=(
                f"Tahmini kalan faydalı ömür (RUL) {rul_text} ile güvenli bölgede. "
                f"Baskın SHAP göstergesi: {root_label}."
            ),
            actions=[
                "Mevcut operasyon profilini koru ve periyodik telemetri trendlerini izle.",
                family_actions[-1],
            ],
            root_cause_sensor=root_label,
        )

    if status == "BAKIM PLANLA":
        return MaintenanceRecipe(
            title="Planlı Türbin Bakımı — RUL Azalma Uyarısı",
            priority="ORTA",
            summary=(
                f"Tahmini kalan faydalı ömür {rul_text} seviyesine geriledi. "
                f"Bozulmayı tetikleyen baskın kök neden: {root_label}."
            ),
            actions=[
                "En yakın planlı duruş penceresi için bakım iş emri ve yedek parça hazırlığı başlat.",
                *family_actions[:2],
            ],
            root_cause_sensor=root_label,
        )

    return MaintenanceRecipe(
        title="ACİL MÜDAHALE: Kritik Türbin RUL Eşiği — Kontrollü Duruş",
        priority="KRİTİK",
        summary=(
            f"Tahmini kalan faydalı ömür {rul_text} ile kritik eşik altında! "
            f"Acil müdahale gerektiren baskın kök neden: {root_label}."
        ),
        actions=[
            "Üniteyi derhal yükten düşürerek kontrollü duruş prosedürünü başlat ve yedek türbini devreye al.",
            *family_actions[:2],
        ],
        root_cause_sensor=root_label,
    )


# =============================================================================
# Dual-Engine Predictive Maintenance & XAI Decision Engine
# =============================================================================


def _load_strict_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(f"Required artifact JSON not found: {path}")

    def _reject_non_finite(token: str) -> Any:
        raise ValueError(f"Non-finite JSON constant {token!r} in {path.name}.")

    raw = path.read_text(encoding="utf-8")
    data = json.loads(raw, parse_constant=_reject_non_finite)
    if not isinstance(data, dict):
        raise ValueError(f"Expected JSON object in {path.name}.")
    return data


class PredictiveMaintenanceEngine:
    """Thread-safe dual-engine inference, SHAP XAI, alarm transition & ROI service."""

    def __init__(
        self,
        project_root: str | Path | None = None,
        device: str | None = None,
    ) -> None:
        self.project_root: Path = (
            Path(project_root).resolve()
            if project_root is not None
            else DEFAULT_PROJECT_ROOT
        )
        self.models_dir: Path = self.project_root / "ml" / "models"
        self.reports_dir: Path = self.project_root / "ml" / "reports"
        self.models_loaded: bool = False

        # --- Motor A (NASA C-MAPSS FD001) artifacts (read-only) ---
        nasa_meta = _load_strict_json(self.models_dir / "nasa_metadata.json")
        self.nasa_best_model_name: str = str(nasa_meta["best_model_name"])
        self.nasa_best_tree_model_name: str = str(nasa_meta["best_tree_model_name"])
        self.nasa_active_op_cols: list[str] = list(nasa_meta["active_op_cols"])
        self.nasa_active_sensor_cols: list[str] = list(nasa_meta["active_sensor_cols"])
        self.nasa_required_base_cols: list[str] = (
            self.nasa_active_op_cols + self.nasa_active_sensor_cols
        )
        self.nasa_feature_columns: list[str] = list(nasa_meta["feature_columns"])
        self.nasa_rul_cap: float = float(nasa_meta.get("rul_cap", NASA_RUL_CAP))
        self.nasa_seq_len: int = int(nasa_meta.get("seq_len", 20))
        self.nasa_buffer_maxlen: int = max(40, 2 * self.nasa_seq_len)
        self.nasa_feature_label_map: dict[str, str] = build_nasa_feature_label_map(
            self.nasa_feature_columns
        )

        nasa_model_path = self.project_root / str(nasa_meta["best_model_path"])
        nasa_scaler_path = self.project_root / str(nasa_meta["scaler_path"])
        nasa_explainer_rel = nasa_meta.get("explainer_path")
        nasa_explainer_path = (
            self.project_root / str(nasa_explainer_rel)
            if nasa_explainer_rel
            else None
        )

        self.nasa_lstm_model, self.nasa_lstm_meta = load_nasa_lstm_checkpoint(
            nasa_model_path, device=device
        )
        self.device: str = str(self.nasa_lstm_meta["device"])
        self.nasa_scaler: Any = joblib.load(nasa_scaler_path)
        if nasa_explainer_path is not None and nasa_explainer_path.is_file():
            self.nasa_explainer: Any = joblib.load(nasa_explainer_path)
        else:
            nasa_tree_path = self.project_root / str(nasa_meta["best_tree_model_path"])
            self.nasa_explainer = shap.TreeExplainer(joblib.load(nasa_tree_path))

        # --- Motor B (AI4I 2020) artifacts (read-only) ---
        ai4i_meta = _load_strict_json(self.models_dir / "ai4i_metadata.json")
        self.ai4i_binary_model_name: str = str(ai4i_meta["best_binary_model_name"])
        self.ai4i_multiclass_model_name: str = str(
            ai4i_meta["best_multiclass_model_name"]
        )
        self.ai4i_feature_columns: list[str] = list(
            ai4i_meta.get("feature_columns", AI4I_FEATURE_COLS)
        )
        self.ai4i_class_names: list[str] = list(
            ai4i_meta.get("class_names", AI4I_CLASS_NAMES)
        )
        self.ai4i_optimal_threshold: float = float(ai4i_meta["optimal_threshold"])

        ai4i_binary_path = self.project_root / str(ai4i_meta["binary_model_path"])
        ai4i_mc_path = self.project_root / str(ai4i_meta["multiclass_model_path"])
        ai4i_scaler_path = self.project_root / str(ai4i_meta["scaler_path"])
        ai4i_explainer_rel = ai4i_meta.get("explainer_path")
        ai4i_explainer_path = (
            self.project_root / str(ai4i_explainer_rel)
            if ai4i_explainer_rel
            else None
        )

        self.ai4i_binary_model: Any = joblib.load(ai4i_binary_path)
        self.ai4i_multiclass_model: Any = joblib.load(ai4i_mc_path)
        self.ai4i_scaler: Any = joblib.load(ai4i_scaler_path)
        if ai4i_explainer_path is not None and ai4i_explainer_path.is_file():
            self.ai4i_explainer: Any = joblib.load(ai4i_explainer_path)
        else:
            self.ai4i_explainer = shap.TreeExplainer(self.ai4i_binary_model)

        # --- ML Evaluation Reports (read-only) ---
        self._metrics_report: dict[str, Any] = _load_strict_json(
            self.reports_dir / "metrics.json"
        )
        self._confusion_matrices_report: dict[str, Any] = _load_strict_json(
            self.reports_dir / "confusion_matrices.json"
        )
        cost_curve_raw: dict[str, Any] = _load_strict_json(
            self.reports_dir / "cost_curve.json"
        )
        self._cost_val_y_true: np.ndarray = np.asarray(
            cost_curve_raw["validation_y_true"], dtype=np.int64
        )
        self._cost_val_y_proba: np.ndarray = np.asarray(
            cost_curve_raw["validation_y_proba"], dtype=np.float64
        )
        if (
            self._cost_val_y_true.size == 0
            or self._cost_val_y_true.shape != self._cost_val_y_proba.shape
        ):
            raise ValueError("Invalid validation arrays in ml/reports/cost_curve.json.")

        self._cost_curve_summary: dict[str, Any] = {
            key: value
            for key, value in cost_curve_raw.items()
            if key not in {"validation_y_true", "validation_y_proba"}
        }
        self._cost_curve_summary["validation_sample_count"] = int(
            self._cost_val_y_true.size
        )

        # --- Thread-safe live runtime state ---
        self._lock = threading.RLock()
        self._nasa_buffers: dict[str, deque[dict[str, float]]] = {}
        self._machine_states: dict[str, _MachineRuntimeState] = {}
        self._fleet_latest: dict[str, PredictionResult] = {}

        # Warm up both TreeExplainers once so live SHAP stays well under 50 ms
        _ = self.nasa_explainer.shap_values(
            np.zeros((1, len(self.nasa_feature_columns)), dtype=np.float64)
        )
        _ = self.ai4i_explainer.shap_values(
            np.zeros((1, len(self.ai4i_feature_columns)), dtype=np.float64)
        )
        self.models_loaded = True

    # -------------------------------------------------------------------------
    # Hardware-Agnostic Engine Routing & Sensor Parsing
    # -------------------------------------------------------------------------

    def _has_ai4i_core_sensors(self, sensors: dict[str, float | int | str]) -> bool:
        return all(
            (canonical in sensors or raw in sensors)
            for raw, canonical in AI4I_RAW_TO_CANONICAL.items()
        )

    def _has_nasa_base_sensors(self, sensors: dict[str, float | int | str]) -> bool:
        return all(col in sensors for col in self.nasa_required_base_cols)

    def resolve_engine(
        self,
        source_type: SourceType,
        sensors: dict[str, float | int | str],
    ) -> RoutedEngine:
        """Resolve which ML engine should process a telemetry payload."""
        if source_type == "nasa_rul":
            return "nasa_rul"
        if source_type == "ai4i_fault":
            return "ai4i_fault"
        if source_type == "iot_esp32":
            if self._has_ai4i_core_sensors(sensors):
                return "ai4i_fault"
            if self._has_nasa_base_sensors(sensors):
                return "nasa_rul"
            raise ValueError(
                "iot_esp32 payload sensors match neither AI4I core sensors "
                "(air_temp, process_temp, rpm, torque, tool_wear) nor NASA 17 active channels."
            )
        raise ValueError(f"Unsupported source_type: {source_type!r}.")

    def _parse_nasa_record(
        self, sensors: dict[str, float | int | str]
    ) -> dict[str, float]:
        missing = [
            col
            for col in self.nasa_required_base_cols
            if col not in sensors or sensors[col] is None
        ]
        if missing:
            raise ValueError(
                f"Missing required NASA telemetry channels ({len(missing)}): {missing}"
            )

        parsed: dict[str, float] = {}
        for col in self.nasa_required_base_cols:
            raw_val = sensors[col]
            if isinstance(raw_val, bool):
                raise ValueError(f"NASA sensor '{col}' cannot be a boolean value.")
            try:
                fval = float(raw_val)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"Non-numeric value for NASA sensor '{col}': {raw_val!r}"
                ) from exc
            if not math.isfinite(fval):
                raise ValueError(
                    f"Non-finite value for NASA sensor '{col}': {raw_val!r}"
                )
            parsed[col] = fval
        return parsed

    def _prepare_ai4i_input(
        self,
        sensors: dict[str, float | int | str],
        source_type: SourceType,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = dict(sensors)
        # Hardware ESP32 nodes stream physical sensors; if categorical product grade
        # is omitted on iot_esp32 after all 5 physical sensors are verified, default to 'M'.
        if (
            source_type == "iot_esp32"
            and "type" not in payload
            and "Type" not in payload
            and "type_code" not in payload
        ):
            payload["type"] = "M"
        return payload

    # -------------------------------------------------------------------------
    # Motor A (NASA) & Motor B (AI4I) Core Inference
    # -------------------------------------------------------------------------

    def _run_nasa_inference(
        self,
        records: list[dict[str, float]],
    ) -> tuple[float, float, HealthStatus, HealthColor, list[ShapContributor], MaintenanceRecipe]:
        rows: list[dict[str, float | int]] = [
            {"unit_id": 0, "cycle": idx, **rec}
            for idx, rec in enumerate(records, start=1)
        ]
        raw_df = pd.DataFrame(rows)
        enriched_df = add_nasa_rolling_features(
            raw_df,
            active_sensor_cols=self.nasa_active_sensor_cols,
            windows=NASA_ROLLING_WINDOWS,
            group_col="unit_id",
        )
        x_raw = enriched_df[self.nasa_feature_columns].to_numpy(dtype=np.float64)
        x_scaled = self.nasa_scaler.transform(x_raw)

        seq, _ = build_nasa_sequences(
            enriched_df,
            feature_columns=self.nasa_feature_columns,
            scaled_matrix=x_scaled,
            seq_len=self.nasa_seq_len,
            target_col=None,
            last_only=True,
        )
        predicted_rul = round(
            float(
                predict_nasa_lstm(
                    self.nasa_lstm_model,
                    seq,
                    device=self.device,
                    rul_cap=self.nasa_rul_cap,
                )[0]
            ),
            4,
        )
        predicted_rul = float(np.clip(predicted_rul, 0.0, self.nasa_rul_cap))

        x_last_scaled = np.ascontiguousarray(x_scaled[-1:], dtype=np.float64)
        raw_shap = self.nasa_explainer.shap_values(x_last_scaled)
        shap_2d = normalize_shap_values(raw_shap, class_index=0)
        shap_dicts = extract_top_shap_contributors(
            shap_2d[0],
            feature_names=self.nasa_feature_columns,
            feature_values=x_raw[-1],
            top_k=5,
            label_map=self.nasa_feature_label_map,
            higher_value_is_risk=False,
        )
        top_shap = [ShapContributor(**item) for item in shap_dicts]

        health_score = compute_nasa_health_score(predicted_rul, self.nasa_rul_cap)
        status, color = classify_health_score(health_score)
        recipe = generate_maintenance_recipe(
            routed_engine="nasa_rul",
            status=status,
            top_shap=top_shap,
            predicted_rul=predicted_rul,
        )
        return predicted_rul, health_score, status, color, top_shap, recipe

    def _run_ai4i_inference(
        self,
        sensors: dict[str, float | int | str],
        source_type: SourceType,
    ) -> tuple[
        float,
        FaultClass,
        float,
        HealthStatus,
        HealthColor,
        list[ShapContributor],
        MaintenanceRecipe,
    ]:
        prepared = self._prepare_ai4i_input(sensors, source_type)
        feat_df = engineer_ai4i_features(prepared)
        x_raw = feat_df[self.ai4i_feature_columns].to_numpy(dtype=np.float64)
        x_scaled = np.ascontiguousarray(
            self.ai4i_scaler.transform(x_raw), dtype=np.float64
        )

        bin_proba = self.ai4i_binary_model.predict_proba(x_scaled)[0]
        failure_prob = round(float(np.clip(float(bin_proba[1]), 0.0, 1.0)), 6)

        mc_proba = self.ai4i_multiclass_model.predict_proba(x_scaled)[0]
        fault_idx = int(np.argmax(mc_proba))
        fault_class: FaultClass = self.ai4i_class_names[fault_idx]  # type: ignore[assignment]

        raw_shap = self.ai4i_explainer.shap_values(x_scaled)
        shap_2d = normalize_shap_values(raw_shap, class_index=1)
        shap_dicts = extract_top_shap_contributors(
            shap_2d[0],
            feature_names=self.ai4i_feature_columns,
            feature_values=x_raw[0],
            top_k=5,
            label_map=AI4I_FEATURE_LABELS,
            higher_value_is_risk=True,
        )
        top_shap = [ShapContributor(**item) for item in shap_dicts]

        health_score = compute_ai4i_health_score(
            failure_prob, optimal_threshold=self.ai4i_optimal_threshold
        )
        status, color = classify_health_score(health_score)
        recipe = generate_maintenance_recipe(
            routed_engine="ai4i_fault",
            status=status,
            top_shap=top_shap,
            failure_probability=failure_prob,
            fault_class=fault_class,
        )
        return (
            failure_prob,
            fault_class,
            health_score,
            status,
            color,
            top_shap,
            recipe,
        )

    # -------------------------------------------------------------------------
    # Alarm State-Transition Detection (Anti-Spam)
    # -------------------------------------------------------------------------

    def _build_alarm_message(
        self,
        machine_id: str,
        routed_engine: RoutedEngine,
        previous_status: HealthStatus | None,
        status: HealthStatus,
        health_score: float,
        predicted_rul: float | None,
        failure_probability: float | None,
        previous_fault_class: FaultClass | None,
        fault_class: FaultClass | None,
        root_cause_sensor: str,
    ) -> str:
        if previous_status is not None and previous_status != status:
            transition_txt = f"{previous_status} -> {status}"
        elif (
            previous_status == status
            and status == "ACİL MÜDAHALE"
            and fault_class is not None
            and fault_class != "Normal"
        ):
            if (
                previous_fault_class is not None
                and previous_fault_class != "Normal"
                and previous_fault_class != fault_class
            ):
                transition_txt = (
                    f"KRİTİK SINIF DEĞİŞİMİ: {previous_fault_class} → {fault_class}"
                )
            else:
                transition_txt = f"KRİTİK SINIF DEĞİŞİMİ: {fault_class}"
        elif (
            previous_status == status
            and fault_class is not None
            and fault_class != "Normal"
        ):
            if (
                previous_fault_class is not None
                and previous_fault_class != "Normal"
                and previous_fault_class != fault_class
            ):
                transition_txt = (
                    f"SINIF DEĞİŞİMİ: {previous_fault_class} → {fault_class}"
                )
            else:
                transition_txt = f"SINIF DEĞİŞİMİ: {fault_class}"
        else:
            transition_txt = f"{status}"
        if routed_engine == "nasa_rul":
            rul_txt = f"{predicted_rul:.1f}" if predicted_rul is not None else "?"
            return (
                f"[{machine_id}] {transition_txt} (Sağlık: {health_score:.1f}/100, "
                f"Tahmini RUL: {rul_txt} döngü, Kök Neden: {root_cause_sensor})."
            )
        prob_txt = (
            f"%{failure_probability * 100.0:.1f}"
            if failure_probability is not None
            else "?"
        )
        cls_txt = fault_class if fault_class is not None else "Normal"
        return (
            f"[{machine_id}] {transition_txt} (Sağlık: {health_score:.1f}/100, "
            f"Arıza Olasılığı: {prob_txt}, Sınıf: {cls_txt}, Kök Neden: {root_cause_sensor})."
        )

    def _detect_alarm_transition_locked(
        self,
        machine_id: str,
        routed_engine: RoutedEngine,
        status: HealthStatus,
        health_score: float,
        predicted_rul: float | None,
        failure_probability: float | None,
        fault_class: FaultClass | None,
        root_cause_sensor: str,
    ) -> AlarmTransition | None:
        prev_state = self._machine_states.get(machine_id)
        prev_status = prev_state.last_status if prev_state is not None else None
        prev_fault = prev_state.last_fault_class if prev_state is not None else None

        transition: AlarmTransition | None = None
        if status in ("BAKIM PLANLA", "ACİL MÜDAHALE"):
            status_changed = prev_status != status
            fault_changed = (
                fault_class is not None
                and fault_class != "Normal"
                and fault_class != prev_fault
            )
            if status_changed or fault_changed:
                severity: AlarmSeverity = (
                    "critical" if status == "ACİL MÜDAHALE" else "warning"
                )
                msg = self._build_alarm_message(
                    machine_id=machine_id,
                    routed_engine=routed_engine,
                    previous_status=prev_status,
                    status=status,
                    health_score=health_score,
                    predicted_rul=predicted_rul,
                    failure_probability=failure_probability,
                    previous_fault_class=prev_fault,
                    fault_class=fault_class,
                    root_cause_sensor=root_cause_sensor,
                )
                transition = AlarmTransition(
                    previous_status=prev_status,
                    severity=severity,
                    message=msg,
                )

        self._machine_states[machine_id] = _MachineRuntimeState(
            last_status=status,
            last_fault_class=fault_class,
        )
        return transition

    # -------------------------------------------------------------------------
    # Public API Methods (REST Endpoints)
    # -------------------------------------------------------------------------

    def evaluate_telemetry(
        self, payload: TelemetryIn
    ) -> tuple[PredictionResult, AlarmTransition | None]:
        """Process live telemetry, update per-machine state, and detect alarm transitions."""
        t0 = time.perf_counter()
        routed_engine = self.resolve_engine(payload.source_type, payload.sensors)

        with self._lock:
            if routed_engine == "nasa_rul":
                parsed_nasa = self._parse_nasa_record(payload.sensors)
                buf = self._nasa_buffers.get(payload.machine_id)
                if buf is None:
                    buf = deque(maxlen=self.nasa_buffer_maxlen)
                    self._nasa_buffers[payload.machine_id] = buf
                buf.append(parsed_nasa)
                records_snapshot = list(buf)

                (
                    predicted_rul,
                    health_score,
                    status,
                    color,
                    top_shap,
                    recipe,
                ) = self._run_nasa_inference(records_snapshot)
                failure_probability: float | None = None
                fault_class: FaultClass | None = None
                optimal_threshold: float | None = None
            else:
                (
                    failure_probability,
                    fault_class,
                    health_score,
                    status,
                    color,
                    top_shap,
                    recipe,
                ) = self._run_ai4i_inference(payload.sensors, payload.source_type)
                predicted_rul = None
                optimal_threshold = self.ai4i_optimal_threshold

            transition = self._detect_alarm_transition_locked(
                machine_id=payload.machine_id,
                routed_engine=routed_engine,
                status=status,
                health_score=health_score,
                predicted_rul=predicted_rul,
                failure_probability=failure_probability,
                fault_class=fault_class,
                root_cause_sensor=recipe.root_cause_sensor,
            )

            inference_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            result = PredictionResult(
                machine_id=payload.machine_id,
                source_type=payload.source_type,
                routed_engine=routed_engine,
                timestamp=payload.timestamp,
                cycle=payload.cycle,
                health_score=health_score,
                status=status,
                color=color,
                predicted_rul=predicted_rul,
                failure_probability=failure_probability,
                fault_class=fault_class,
                optimal_threshold=optimal_threshold,
                top_shap=top_shap,
                recipe=recipe,
                sensors=dict(payload.sensors),
                alarm_triggered=(transition is not None),
                alarm_id=None,
                inference_ms=inference_ms,
            )
            self._fleet_latest[payload.machine_id] = result
            return result.model_copy(deep=True), transition

    def predict_what_if(self, request: WhatIfRequest) -> WhatIfResponse:
        """Run isolated, zero-side-effect What-If inference without touching live state."""
        t0 = time.perf_counter()
        routed_engine = self.resolve_engine(request.source_type, request.sensors)

        if routed_engine == "nasa_rul":
            parsed_nasa = self._parse_nasa_record(request.sensors)
            (
                predicted_rul,
                health_score,
                status,
                color,
                top_shap,
                recipe,
            ) = self._run_nasa_inference([parsed_nasa])
            failure_probability: float | None = None
            fault_class: FaultClass | None = None
            optimal_threshold: float | None = None
        else:
            (
                failure_probability,
                fault_class,
                health_score,
                status,
                color,
                top_shap,
                recipe,
            ) = self._run_ai4i_inference(request.sensors, request.source_type)
            predicted_rul = None
            optimal_threshold = self.ai4i_optimal_threshold

        inference_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        return WhatIfResponse(
            machine_id=request.machine_id,
            source_type=request.source_type,
            routed_engine=routed_engine,
            timestamp=datetime.now(timezone.utc),
            cycle=request.cycle,
            health_score=health_score,
            status=status,
            color=color,
            predicted_rul=predicted_rul,
            failure_probability=failure_probability,
            fault_class=fault_class,
            optimal_threshold=optimal_threshold,
            top_shap=top_shap,
            recipe=recipe,
            sensors=dict(request.sensors),
            alarm_triggered=False,
            alarm_id=None,
            inference_ms=inference_ms,
            persisted=False,
        )

    def simulate_cost(
        self, request: CostSimulationRequest
    ) -> CostSimulationResponse:
        """Recompute optimal threshold and ROI savings for dynamic FN/FP costs."""
        result = compute_cost_curve(
            self._cost_val_y_true,
            self._cost_val_y_proba,
            fn_cost=float(request.fn_cost),
            fp_cost=float(request.fp_cost),
        )
        curve = result["curve"]
        opt_t = float(result["optimal_threshold"])
        base_t = float(result["baseline_threshold"])

        opt_point = next(
            p for p in curve if abs(float(p["threshold"]) - opt_t) <= 1e-9
        )
        base_point = next(
            p for p in curve if abs(float(p["threshold"]) - base_t) <= 1e-9
        )

        return CostSimulationResponse(
            fn_cost=float(result["fn_cost"]),
            fp_cost=float(result["fp_cost"]),
            optimal_threshold=opt_t,
            optimal_cost=float(result["optimal_cost"]),
            optimal_fn=int(opt_point["fn"]),
            optimal_fp=int(opt_point["fp"]),
            optimal_f1=float(opt_point["f1"]),
            optimal_recall=float(opt_point["recall"]),
            optimal_precision=float(opt_point["precision"]),
            baseline_threshold=base_t,
            baseline_cost=float(result["baseline_cost"]),
            baseline_fn=int(base_point["fn"]),
            baseline_fp=int(base_point["fp"]),
            baseline_f1=float(base_point["f1"]),
            baseline_recall=float(base_point["recall"]),
            baseline_precision=float(base_point["precision"]),
            savings_amount=float(result["savings_amount"]),
            savings_pct=float(result["savings_pct"]),
            curve=[CostCurvePoint(**pt) for pt in curve],
        )

    def get_model_metrics(self) -> dict[str, Any]:
        """Return merged ML model metrics, confusion matrices, and cost summary."""
        return {
            "nasa_rul": copy.deepcopy(self._metrics_report["nasa_rul"]),
            "ai4i_fault": copy.deepcopy(self._metrics_report["ai4i_fault"]),
            "confusion_matrices": copy.deepcopy(self._confusion_matrices_report),
            "cost_curve": copy.deepcopy(self._cost_curve_summary),
        }

    def get_fleet_snapshot(self) -> FleetSnapshotResponse:
        """Return a thread-safe snapshot of all active machines' latest predictions."""
        with self._lock:
            machines = {
                mid: pred.model_copy(deep=True)
                for mid, pred in self._fleet_latest.items()
            }
        return FleetSnapshotResponse(
            timestamp=datetime.now(timezone.utc),
            machine_count=len(machines),
            machines=machines,
        )

    def get_health_metadata(self) -> dict[str, Any]:
        """Return loaded model names, device, and readiness flags for /health."""
        return {
            "models_loaded": self.models_loaded,
            "nasa_model": self.nasa_best_model_name,
            "nasa_tree_model": self.nasa_best_tree_model_name,
            "ai4i_binary_model": self.ai4i_binary_model_name,
            "ai4i_multiclass_model": self.ai4i_multiclass_model_name,
            "device": self.device,
        }

    def reset_runtime_state(self) -> None:
        """Clear all live rolling buffers, alarm states, and fleet snapshot."""
        with self._lock:
            self._nasa_buffers.clear()
            self._machine_states.clear()
            self._fleet_latest.clear()


__all__ = [
    "AlarmTransition",
    "DEFAULT_PROJECT_ROOT",
    "PredictiveMaintenanceEngine",
    "build_nasa_feature_label_map",
    "classify_health_score",
    "compute_ai4i_health_score",
    "compute_nasa_health_score",
    "generate_maintenance_recipe",
]
