"""Pytest suite for ML pipeline artifacts, leakage guards, inference, and SHAP."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shap

from backend.engine import PredictiveMaintenanceEngine
from ml.verify_ml import (
    check_artifacts_exist,
    check_fleet_simulator_contract,
    check_motor_a_live_and_whatif,
    check_motor_b_live_and_whatif,
    check_reports_and_cost_simulation,
    check_zero_data_leakage,
)


def test_ml_artifacts_exist(project_root: Path) -> None:
    res = check_artifacts_exist(project_root=project_root)
    assert res["files_verified"] == 14
    assert res["models_count"] == 9
    assert res["reports_count"] == 3
    assert res["processed_count"] == 2


def test_zero_data_leakage(project_root: Path) -> None:
    res = check_zero_data_leakage(project_root=project_root)
    assert res["nasa_train_units"] == 80
    assert res["nasa_val_units"] == 20
    assert res["nasa_scaler_n"] == 16561
    assert res["ai4i_scaler_n"] == 7000
    assert res["ai4i_forbidden_cols_found"] == 0
    assert res["ai4i_sim_udis_unique"] == 360
    assert res["ai4i_train_val_overlap"] == 0


def test_zero_data_leakage_without_raw_data(project_root: Path, tmp_path: Path) -> None:
    res = check_zero_data_leakage(project_root=project_root, raw_dir=tmp_path)
    assert res["nasa_raw_verified"] is False
    assert res["ai4i_raw_verified"] is False
    assert res["nasa_train_units"] == 80
    assert res["nasa_val_units"] == 20
    assert res["nasa_scaler_n"] == 16561
    assert res["ai4i_scaler_n"] == 7000
    assert res["ai4i_forbidden_cols_found"] == 0
    assert res["ai4i_sim_udis_unique"] == 360


def test_reports_and_cost_simulation(project_root: Path) -> None:
    res = check_reports_and_cost_simulation(project_root=project_root)
    assert res["nasa_best_model"] == "lstm"
    assert res["nasa_best_tree_model"] == "xgboost"
    assert len(res["dynamic_scenarios"]) == 3


def test_motor_a_live_and_whatif(project_root: Path) -> None:
    res = check_motor_a_live_and_whatif(project_root=project_root)
    assert res["shap_avg_ms"] < 50.0
    rul = res["live_rul_default"]
    assert rul["MCH-001"] > rul["MCH-002"] > rul["MCH-003"]


def test_motor_b_live_and_whatif(project_root: Path) -> None:
    res = check_motor_b_live_and_whatif(project_root=project_root)
    assert res["shap_avg_ms"] < 50.0
    assert res["mch006_tail_max_prob"] > 0.50
    assert len(res["mch006_tail_fault_classes"]) >= 1


def test_fleet_simulator_contract(project_root: Path) -> None:
    res = check_fleet_simulator_contract(project_root=project_root)
    assert res["fleet_size"] == 6
    assert res["total_records_verified"] == 945


def test_ondemand_nasa_explainer_and_single_checkpoint(
    project_root: Path,
    shared_engine: PredictiveMaintenanceEngine,
) -> None:
    models_dir = project_root / "ml" / "models"
    assert not (models_dir / "nasa_tree_explainer.joblib").exists()
    assert not (models_dir / "nasa_best_model.pt").exists()
    assert (models_dir / "nasa_lstm_model.pt").is_file()

    nasa_meta = json.loads((models_dir / "nasa_metadata.json").read_text(encoding="utf-8"))
    assert nasa_meta["best_model_path"] == "ml/models/nasa_lstm_model.pt"

    assert shared_engine.models_loaded is True
    assert isinstance(shared_engine.nasa_explainer, shap.TreeExplainer)
    assert isinstance(shared_engine.ai4i_explainer, shap.TreeExplainer)

    probe = np.zeros((1, len(shared_engine.nasa_feature_columns)), dtype=np.float64)
    shap_vals = np.asarray(shared_engine.nasa_explainer.shap_values(probe), dtype=np.float64)
    assert shap_vals.shape[-1] == len(shared_engine.nasa_feature_columns)
    assert np.all(np.isfinite(shap_vals))
