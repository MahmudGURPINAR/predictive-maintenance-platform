"""ML Pipeline End-to-End Integration, Latency, Leakage, and Contract Verification.

100% read-only verification script covering Motor A (NASA C-MAPSS FD001 RUL),
Motor B (AI4I 2020 Fault Diagnosis & Cost Optimization), real-time TreeExplainer
SHAP latency, strict JSON reports, and the 6-machine simulator fleet contract.

Usage:
    python -m ml.verify_ml
    python -m ml.verify_ml --json
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path
from typing import Any, Callable

# Allow running both `python -m ml.verify_ml` and `python ml/verify_ml.py`
PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import joblib
import numpy as np
import pandas as pd
import shap
import torch

from ml.utils.features import (
    AI4I_CLASS_NAMES,
    AI4I_FEATURE_COLS,
    AI4I_FEATURE_LABELS,
    NASA_SENSOR_LABELS,
    build_nasa_inference_features,
    build_nasa_sequences,
    compute_nasa_test_rul,
    engineer_ai4i_features,
    load_ai4i_dataset,
    load_nasa_fd001,
    split_ai4i_stratified,
)
from ml.utils.lstm_model import load_nasa_lstm_checkpoint, predict_nasa_lstm
from ml.utils.metrics import (
    compute_cost_curve,
    extract_top_shap_contributors,
    normalize_shap_values,
)

REQUIRED_MODEL_FILES: tuple[str, ...] = (
    "nasa_lstm_model.pt",
    "nasa_best_tree_model.joblib",
    "nasa_scaler.joblib",
    "nasa_metadata.json",
    "ai4i_binary_model.joblib",
    "ai4i_multiclass_model.joblib",
    "ai4i_tree_explainer.joblib",
    "ai4i_scaler.joblib",
    "ai4i_metadata.json",
)

REQUIRED_REPORT_FILES: tuple[str, ...] = (
    "metrics.json",
    "cost_curve.json",
    "confusion_matrices.json",
)

REQUIRED_PROCESSED_FILES: tuple[str, ...] = (
    "nasa_sim_profiles.json",
    "ai4i_sim_profiles.json",
)

FORBIDDEN_AI4I_COLS: set[str] = {
    "UDI",
    "Product ID",
    "Machine failure",
    "TWF",
    "HDF",
    "PWF",
    "OSF",
    "RNF",
}


def _reject_non_finite_json(token: str) -> Any:
    raise ValueError(f"Non-finite JSON token rejected under strict parsing: {token}")


def _load_strict_json(path: Path) -> Any:
    if not path.is_file():
        raise FileNotFoundError(f"JSON file not found: {path}")
    text = path.read_text(encoding="utf-8")
    return json.loads(text, parse_constant=_reject_non_finite_json)


def _resolve_dirs(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
    reports_dir: str | Path | None = None,
    processed_dir: str | Path | None = None,
    raw_dir: str | Path | None = None,
) -> tuple[Path, Path, Path, Path, Path]:
    root = Path(project_root)
    m_dir = Path(models_dir) if models_dir is not None else root / "ml" / "models"
    r_dir = Path(reports_dir) if reports_dir is not None else root / "ml" / "reports"
    p_dir = Path(processed_dir) if processed_dir is not None else root / "data" / "processed"
    raw = Path(raw_dir) if raw_dir is not None else root / "data" / "raw"
    return root, m_dir, r_dir, p_dir, raw


# =============================================================================
# 1. Artifact Integrity Check
# =============================================================================


def check_artifacts_exist(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
    reports_dir: str | Path | None = None,
    processed_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Verify all 14 required ML artifacts exist and are non-empty."""
    _, m_dir, r_dir, p_dir, _ = _resolve_dirs(
        project_root=project_root,
        models_dir=models_dir,
        reports_dir=reports_dir,
        processed_dir=processed_dir,
    )

    checks: list[Path] = (
        [m_dir / name for name in REQUIRED_MODEL_FILES]
        + [r_dir / name for name in REQUIRED_REPORT_FILES]
        + [p_dir / name for name in REQUIRED_PROCESSED_FILES]
    )

    missing: list[str] = []
    empty: list[str] = []
    total_bytes = 0
    for path in checks:
        if not path.is_file():
            missing.append(str(path))
        else:
            size = path.stat().st_size
            if size <= 0:
                empty.append(str(path))
            total_bytes += size

    if missing:
        raise FileNotFoundError(f"Missing required ML artifacts ({len(missing)}): {missing}")
    if empty:
        raise ValueError(f"Empty (0-byte) ML artifacts ({len(empty)}): {empty}")

    return {
        "files_verified": len(checks),
        "models_count": len(REQUIRED_MODEL_FILES),
        "reports_count": len(REQUIRED_REPORT_FILES),
        "processed_count": len(REQUIRED_PROCESSED_FILES),
        "total_size_kb": round(total_bytes / 1024.0, 2),
    }


# =============================================================================
# 2. Zero Data Leakage Verification
# =============================================================================


def check_zero_data_leakage(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
    processed_dir: str | Path | None = None,
    raw_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Verify NASA unit split/scaler/profiles and AI4I split/scaler/UDI isolation."""
    _, m_dir, _, p_dir, raw = _resolve_dirs(
        project_root=project_root,
        models_dir=models_dir,
        processed_dir=processed_dir,
        raw_dir=raw_dir,
    )

    # --- NASA Leakage Checks ---
    nasa_meta = _load_strict_json(m_dir / "nasa_metadata.json")
    train_units = [int(u) for u in nasa_meta["train_units"]]
    val_units = [int(u) for u in nasa_meta["val_units"]]
    if len(train_units) != 80 or len(val_units) != 20:
        raise ValueError(
            f"NASA unit split mismatch: train={len(train_units)}, val={len(val_units)} (expected 80/20)."
        )
    if not set(train_units).isdisjoint(set(val_units)):
        raise ValueError("NASA train_units and val_units overlap!")

    nasa_scaler = joblib.load(m_dir / "nasa_scaler.joblib")
    nasa_n_seen = int(nasa_scaler.n_samples_seen_)
    if nasa_n_seen != 16561:
        raise ValueError(
            f"NASA scaler n_samples_seen_={nasa_n_seen} != 16561 (train-only row count)."
        )

    nasa_sim = _load_strict_json(p_dir / "nasa_sim_profiles.json")
    expected_nasa_map = {"MCH-001": 12, "MCH-002": 17, "MCH-003": 34}
    active_raw_cols = list(nasa_meta["active_op_cols"]) + list(nasa_meta["active_sensor_cols"])

    nasa_raw_files_present = (
        (raw / "train_FD001.txt").is_file()
        and (raw / "test_FD001.txt").is_file()
        and (raw / "RUL_FD001.txt").is_file()
    )
    test_with_rul: pd.DataFrame | None = None
    if nasa_raw_files_present:
        _, test_raw, rul_test = load_nasa_fd001(raw)
        test_with_rul = compute_nasa_test_rul(test_raw, rul_test, cap=int(nasa_meta["rul_cap"]))

    seen_nasa_ids: dict[str, int] = {}
    for prof in nasa_sim["profiles"]:
        mid = str(prof["machine_id"])
        uid = int(prof["test_unit_id"])
        seen_nasa_ids[mid] = uid
        if not prof.get("records"):
            raise ValueError(f"{mid} (unit {uid}) has empty simulator records.")
        if test_with_rul is not None:
            unit_df = (
                test_with_rul[test_with_rul["unit_id"] == uid]
                .sort_values("cycle", kind="mergesort")
                .reset_index(drop=True)
            )
            if len(prof["records"]) != len(unit_df):
                raise ValueError(
                    f"{mid} (unit {uid}) cycle count {len(prof['records'])} != raw test_FD001 {len(unit_df)}."
                )
            for idx, rec in enumerate(prof["records"]):
                row = unit_df.iloc[idx]
                if int(rec["cycle"]) != int(row["cycle"]):
                    raise ValueError(f"{mid} cycle mismatch at index {idx}.")
                for col in active_raw_cols:
                    if not math.isclose(float(rec["sensors"][col]), float(row[col]), rel_tol=1e-9, abs_tol=1e-9):
                        raise ValueError(f"{mid} sensor '{col}' differs from raw test_FD001 at cycle {rec['cycle']}.")

    if seen_nasa_ids != expected_nasa_map:
        raise ValueError(f"NASA profile unit map mismatch: {seen_nasa_ids} != {expected_nasa_map}.")

    nasa_raw_verified = test_with_rul is not None

    # --- AI4I Leakage Checks ---
    ai4i_meta = _load_strict_json(m_dir / "ai4i_metadata.json")
    ai4i_scaler = joblib.load(m_dir / "ai4i_scaler.joblib")
    ai4i_n_seen = int(ai4i_scaler.n_samples_seen_)
    if ai4i_n_seen != 7000:
        raise ValueError(
            f"AI4I scaler n_samples_seen_={ai4i_n_seen} != 7000 (train-only row count)."
        )

    feat_cols = list(ai4i_meta["feature_columns"])
    if feat_cols != AI4I_FEATURE_COLS:
        raise ValueError(f"AI4I feature_columns mismatch: {feat_cols} != {AI4I_FEATURE_COLS}.")
    leaked_cols = FORBIDDEN_AI4I_COLS.intersection(set(feat_cols))
    if leaked_cols:
        raise ValueError(f"Forbidden leakage columns found in AI4I features: {sorted(leaked_cols)}")

    ai4i_sim = _load_strict_json(p_dir / "ai4i_sim_profiles.json")
    sim_udis = [int(r["source_udi"]) for p in ai4i_sim["profiles"] for r in p["records"]]
    sim_udi_set = set(sim_udis)
    if len(sim_udis) != 360 or len(sim_udi_set) != 360:
        raise ValueError(f"Expected 360 unique AI4I simulator UDIs, got total={len(sim_udis)}, unique={len(sim_udi_set)}.")

    ai4i_raw_verified = False
    if (raw / "ai4i2020.csv").is_file():
        ai_df = load_ai4i_dataset(raw)
        tr_df, va_df, te_df = split_ai4i_stratified(ai_df, val_size=0.15, test_size=0.15, random_state=42)
        train_val_udis = set(int(u) for u in tr_df["UDI"]) | set(int(u) for u in va_df["UDI"])
        test_udis = set(int(u) for u in te_df["UDI"])

        overlap_tv = sim_udi_set.intersection(train_val_udis)
        if overlap_tv:
            raise ValueError(f"AI4I simulator profile leakage: {len(overlap_tv)} UDIs overlap Train/Val!")
        if not sim_udi_set.issubset(test_udis):
            raise ValueError("AI4I simulator UDIs are not a 100% subset of unseen test_df!")
        ai4i_raw_verified = True

    return {
        "nasa_train_units": len(train_units),
        "nasa_val_units": len(val_units),
        "nasa_scaler_n": nasa_n_seen,
        "nasa_raw_verified": nasa_raw_verified,
        "nasa_profiles_raw_exact": nasa_raw_verified,
        "ai4i_scaler_n": ai4i_n_seen,
        "ai4i_forbidden_cols_found": 0,
        "ai4i_sim_udis_unique": len(sim_udi_set),
        "ai4i_raw_verified": ai4i_raw_verified,
        "ai4i_train_val_overlap": 0,
    }


# =============================================================================
# 3. Reports & Dynamic Cost Simulation Contract
# =============================================================================


def check_reports_and_cost_simulation(
    project_root: str | Path = PROJECT_ROOT,
    reports_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Validate strict JSON reports and live dynamic cost-simulation recomputation."""
    _, _, r_dir, _, _ = _resolve_dirs(project_root=project_root, reports_dir=reports_dir)

    metrics = _load_strict_json(r_dir / "metrics.json")
    cost_curve = _load_strict_json(r_dir / "cost_curve.json")
    conf_mats = _load_strict_json(r_dir / "confusion_matrices.json")

    # metrics.json -> nasa_rul
    if "nasa_rul" not in metrics or "ai4i_fault" not in metrics:
        raise ValueError("metrics.json must contain both 'nasa_rul' and 'ai4i_fault'.")

    nasa = metrics["nasa_rul"]
    expected_nasa_models = {"random_forest", "xgboost", "lightgbm", "lstm"}
    if not expected_nasa_models.issubset(set(nasa["models"].keys())):
        raise ValueError(f"metrics.json['nasa_rul']['models'] missing keys: {expected_nasa_models - set(nasa['models'].keys())}")
    nasa_fi = nasa["feature_importance"]
    if len(nasa_fi) != 20 or not all(np.isfinite(x["importance"]) and x["importance"] > 0.0 for x in nasa_fi):
        raise ValueError("metrics.json['nasa_rul']['feature_importance'] must have 20 finite positive items.")

    # metrics.json -> ai4i_fault
    ai4i = metrics["ai4i_fault"]
    if len(ai4i["binary_comparison"]) != 6:
        raise ValueError(f"Expected 6 binary_comparison entries, got {len(ai4i['binary_comparison'])}.")
    if len(ai4i["multiclass_comparison"]) != 3:
        raise ValueError(f"Expected 3 multiclass_comparison entries, got {len(ai4i['multiclass_comparison'])}.")
    ai4i_fi = ai4i["feature_importance"]
    if len(ai4i_fi) != 9:
        raise ValueError(f"Expected 9 AI4I feature_importance entries, got {len(ai4i_fi)}.")
    fi_sum = float(sum(float(x["importance"]) for x in ai4i_fi))
    if abs(fi_sum - 1.0) > 1e-4:
        raise ValueError(f"AI4I feature_importance sum={fi_sum:.6f} != 1.0.")

    # cost_curve.json + 3 dynamic scenarios
    if len(cost_curve["curve"]) != 91:
        raise ValueError(f"Expected 91 cost_curve points, got {len(cost_curve['curve'])}.")
    y_val_true = cost_curve["validation_y_true"]
    y_val_proba = cost_curve["validation_y_proba"]
    if len(y_val_true) != 1500 or len(y_val_proba) != 1500:
        raise ValueError(
            f"Expected 1500 validation_y_true/y_proba entries, got {len(y_val_true)}/{len(y_val_proba)}."
        )

    scenarios = [(50000.0, 1500.0), (100000.0, 500.0), (10000.0, 5000.0)]
    scenario_results: list[dict[str, float]] = []
    for fn_c, fp_c in scenarios:
        res = compute_cost_curve(y_val_true, y_val_proba, fn_cost=fn_c, fp_cost=fp_c)
        if res["optimal_cost"] > res["baseline_cost"] + 1e-9:
            raise ValueError(f"Dynamic cost simulation violated optimal_cost <= baseline_cost for ({fn_c}, {fp_c}).")
        json.dumps(res, allow_nan=False)
        scenario_results.append(
            {
                "fn_cost": fn_c,
                "fp_cost": fp_c,
                "optimal_threshold": float(res["optimal_threshold"]),
                "savings_amount": float(res["savings_amount"]),
                "savings_pct": round(float(res["savings_pct"]), 2),
            }
        )

    # confusion_matrices.json
    sum_050 = int(np.sum(conf_mats["binary_default_050"]["matrix"]))
    sum_opt = int(np.sum(conf_mats["binary_optimal"]["matrix"]))
    mc_arr = np.asarray(conf_mats["multiclass_5"]["matrix"], dtype=np.int64)
    if sum_050 != 1500 or sum_opt != 1500:
        raise ValueError(f"Binary confusion matrix sums invalid: default={sum_050}, optimal={sum_opt} (expected 1500).")
    if mc_arr.shape != (5, 5) or int(mc_arr.sum()) != 1498:
        raise ValueError(f"Multiclass confusion matrix invalid: shape={mc_arr.shape}, sum={int(mc_arr.sum())}.")

    return {
        "nasa_best_model": str(nasa["best_model"]),
        "nasa_best_tree_model": str(nasa["best_tree_model"]),
        "ai4i_best_binary_model": str(ai4i["best_binary_model"]),
        "ai4i_best_multiclass_model": str(ai4i["best_multiclass_model"]),
        "default_optimal_threshold": float(cost_curve["optimal_threshold"]),
        "default_val_savings_amount": float(cost_curve["savings_amount"]),
        "default_val_savings_pct": round(float(cost_curve["savings_pct"]), 2),
        "dynamic_scenarios": scenario_results,
    }


# =============================================================================
# 4. Motor A Live Inference, What-If, LSTM CUDA/CPU & TreeExplainer Latency
# =============================================================================


def check_motor_a_live_and_whatif(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
    processed_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Simulate Backend live buffer, What-If, CUDA/CPU LSTM, and SHAP latency for Motor A."""
    _, m_dir, _, p_dir, _ = _resolve_dirs(
        project_root=project_root,
        models_dir=models_dir,
        processed_dir=processed_dir,
    )

    meta = _load_strict_json(m_dir / "nasa_metadata.json")
    scaler = joblib.load(m_dir / "nasa_scaler.joblib")
    best_tree = joblib.load(m_dir / "nasa_best_tree_model.joblib")
    explainer_path = m_dir / "nasa_tree_explainer.joblib"
    explainer = (
        joblib.load(explainer_path)
        if explainer_path.is_file()
        else shap.TreeExplainer(best_tree)
    )

    active_ops = list(meta["active_op_cols"])
    active_sensors = list(meta["active_sensor_cols"])
    feature_cols = list(meta["feature_columns"])
    rul_cap = float(meta["rul_cap"])
    seq_len = int(meta["seq_len"])

    # Load LSTM on default device (CUDA if available) AND explicit CPU
    default_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    lstm_default, _ = load_nasa_lstm_checkpoint(m_dir / "nasa_lstm_model.pt", device=default_device)
    lstm_cpu, _ = load_nasa_lstm_checkpoint(m_dir / "nasa_lstm_model.pt", device="cpu")

    sim = _load_strict_json(p_dir / "nasa_sim_profiles.json")
    profile_by_id = {str(p["machine_id"]): p for p in sim["profiles"]}

    live_preds_default: dict[str, float] = {}
    live_preds_cpu: dict[str, float] = {}
    tree_preds: dict[str, float] = {}
    sample_scaled_row: np.ndarray | None = None
    sample_feat_row: np.ndarray | None = None

    for mid in ("MCH-001", "MCH-002", "MCH-003"):
        prof = profile_by_id[mid]
        records = prof["records"]

        # Build the rolling feature DataFrame for the last 20 cycles just like live buffer -> sequence
        start_base = max(0, len(records) - seq_len)
        seq_feature_rows: list[np.ndarray] = []
        last_feat_df: pd.DataFrame | None = None
        for end_i in range(start_base, len(records)):
            win_start = max(0, end_i - seq_len + 1)
            history = [records[k]["sensors"] for k in range(win_start, end_i + 1)]
            f_df = build_nasa_inference_features(history, active_ops, active_sensors, feature_cols)
            seq_feature_rows.append(f_df.to_numpy(dtype=np.float64)[0])
            last_feat_df = f_df

        if last_feat_df is None:
            raise RuntimeError(f"Empty records for {mid}.")

        seq_mat_scaled = scaler.transform(np.vstack(seq_feature_rows))
        tmp_df = pd.DataFrame(
            {
                "unit_id": np.zeros(len(seq_feature_rows), dtype=np.int64),
                "cycle": np.arange(1, len(seq_feature_rows) + 1, dtype=np.int64),
            }
        )
        x_seq, _ = build_nasa_sequences(
            tmp_df,
            feature_columns=feature_cols,
            scaled_matrix=seq_mat_scaled,
            seq_len=seq_len,
            target_col=None,
            last_only=True,
        )
        if x_seq.shape != (1, seq_len, len(feature_cols)):
            raise ValueError(f"Unexpected live sequence shape for {mid}: {x_seq.shape}.")

        p_def = float(predict_nasa_lstm(lstm_default, x_seq, device=default_device, rul_cap=rul_cap)[0])
        p_cpu = float(predict_nasa_lstm(lstm_cpu, x_seq, device="cpu", rul_cap=rul_cap)[0])
        scaled_last = seq_mat_scaled[[-1]]
        p_tree = float(np.clip(best_tree.predict(scaled_last)[0], 0.0, rul_cap))

        for val in (p_def, p_cpu, p_tree):
            if not np.isfinite(val) or not (0.0 <= val <= rul_cap):
                raise ValueError(f"Out-of-range or non-finite RUL prediction for {mid}: {val}")

        live_preds_default[mid] = round(p_def, 4)
        live_preds_cpu[mid] = round(p_cpu, 4)
        tree_preds[mid] = round(p_tree, 4)
        if mid == "MCH-003":
            sample_scaled_row = scaled_last
            sample_feat_row = last_feat_df.to_numpy(dtype=np.float64)[0]

    # Physical ordering check: healthy > degrading > critical
    if not (live_preds_default["MCH-001"] > live_preds_default["MCH-002"] > live_preds_default["MCH-003"]):
        raise ValueError(f"NASA RUL ordering violated (default device): {live_preds_default}")
    if not (live_preds_cpu["MCH-001"] > live_preds_cpu["MCH-002"] > live_preds_cpu["MCH-003"]):
        raise ValueError(f"NASA RUL ordering violated (CPU): {live_preds_cpu}")

    # Single-record What-If check (len(history) == 1)
    whatif_rec = [profile_by_id["MCH-002"]["records"][-1]["sensors"]]
    whatif_df = build_nasa_inference_features(whatif_rec, active_ops, active_sensors, feature_cols)
    whatif_scaled = scaler.transform(whatif_df.to_numpy(dtype=np.float64))
    whatif_seq = np.repeat(whatif_scaled[:, np.newaxis, :].astype(np.float32), seq_len, axis=1)
    whatif_lstm_pred = float(predict_nasa_lstm(lstm_cpu, whatif_seq, device="cpu", rul_cap=rul_cap)[0])
    whatif_tree_pred = float(np.clip(best_tree.predict(whatif_scaled)[0], 0.0, rul_cap))
    if not (np.isfinite(whatif_lstm_pred) and np.isfinite(whatif_tree_pred)):
        raise ValueError("Non-finite NASA What-If prediction.")

    # TreeExplainer single-row latency benchmark (1 warmup + 10 timed runs)
    assert sample_scaled_row is not None and sample_feat_row is not None
    _ = explainer.shap_values(sample_scaled_row)
    latencies_ms: list[float] = []
    top5: list[dict[str, Any]] = []
    for _ in range(10):
        t0 = time.perf_counter()
        raw_sv = explainer.shap_values(sample_scaled_row)
        sv = normalize_shap_values(raw_sv)
        top5 = extract_top_shap_contributors(
            sv[0],
            feature_names=feature_cols,
            feature_values=sample_feat_row,
            top_k=5,
            label_map=NASA_SENSOR_LABELS,
            higher_value_is_risk=False,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    if len(top5) != 5 or not all(np.isfinite(c["shap_value"]) for c in top5):
        raise ValueError("Invalid Motor A SHAP top-5 contributors.")
    avg_ms = float(np.mean(latencies_ms))
    max_ms = float(np.max(latencies_ms))
    if avg_ms >= 50.0:
        raise ValueError(f"Motor A TreeExplainer avg latency {avg_ms:.2f}ms >= 50ms limit.")

    return {
        "default_device": str(default_device),
        "live_rul_default": live_preds_default,
        "live_rul_cpu": live_preds_cpu,
        "live_rul_tree": tree_preds,
        "whatif_len1_lstm_rul": round(whatif_lstm_pred, 4),
        "whatif_len1_tree_rul": round(whatif_tree_pred, 4),
        "shap_avg_ms": round(avg_ms, 3),
        "shap_max_ms": round(max_ms, 3),
        "shap_top1": f"{top5[0]['feature']} ({top5[0]['direction']})",
    }


# =============================================================================
# 5. Motor B Live Inference, What-If, 5-Class Diagnosis & TreeExplainer Latency
# =============================================================================


def check_motor_b_live_and_whatif(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
    processed_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Simulate Backend live inference, What-If, 5-class diagnosis, and SHAP latency for Motor B."""
    _, m_dir, _, p_dir, _ = _resolve_dirs(
        project_root=project_root,
        models_dir=models_dir,
        processed_dir=processed_dir,
    )

    meta = _load_strict_json(m_dir / "ai4i_metadata.json")
    scaler = joblib.load(m_dir / "ai4i_scaler.joblib")
    binary_model = joblib.load(m_dir / "ai4i_binary_model.joblib")
    mc_model = joblib.load(m_dir / "ai4i_multiclass_model.joblib")
    explainer = joblib.load(m_dir / "ai4i_tree_explainer.joblib")

    optimal_threshold = float(meta["optimal_threshold"])
    sim = _load_strict_json(p_dir / "ai4i_sim_profiles.json")
    profile_by_id = {str(p["machine_id"]): p for p in sim["profiles"]}

    # Evaluate MCH-004 (all 120 records)
    mch4_df = pd.DataFrame([r["sensors"] for r in profile_by_id["MCH-004"]["records"]])
    mch4_x = scaler.transform(engineer_ai4i_features(mch4_df).to_numpy(dtype=np.float64))
    mch4_probs = np.asarray(binary_model.predict_proba(mch4_x)[:, 1], dtype=np.float64)
    mch4_mean_prob = float(np.mean(mch4_probs))
    if not np.all(np.isfinite(mch4_probs)) or mch4_mean_prob >= optimal_threshold:
        raise ValueError(
            f"MCH-004 healthy mean fault probability {mch4_mean_prob:.4f} >= optimal_threshold {optimal_threshold}."
        )

    # Evaluate MCH-005 (healthy start + failure records) & MCH-006 (critical failure tail)
    mch5_recs = profile_by_id["MCH-005"]["records"]
    mch5_x = scaler.transform(
        engineer_ai4i_features(pd.DataFrame([r["sensors"] for r in mch5_recs])).to_numpy(dtype=np.float64)
    )
    mch5_probs = np.asarray(binary_model.predict_proba(mch5_x)[:, 1], dtype=np.float64)

    mch6_recs = profile_by_id["MCH-006"]["records"]
    mch6_x = scaler.transform(
        engineer_ai4i_features(pd.DataFrame([r["sensors"] for r in mch6_recs])).to_numpy(dtype=np.float64)
    )
    mch6_probs = np.asarray(binary_model.predict_proba(mch6_x)[:, 1], dtype=np.float64)
    mch6_mc_preds = [AI4I_CLASS_NAMES[int(c)] for c in mc_model.predict(mch6_x)]

    critical_tail_probs = mch6_probs[-10:]
    critical_tail_classes = mch6_mc_preds[-10:]
    if float(np.max(critical_tail_probs)) <= 0.50:
        raise ValueError(
            f"MCH-006 critical tail max fault prob {float(np.max(critical_tail_probs)):.4f} <= 0.50."
        )
    valid_fault_set = {"TWF", "HDF", "PWF", "OSF"}
    detected_faults = sorted({c for c in critical_tail_classes if c in valid_fault_set})
    if not detected_faults:
        raise ValueError(f"MCH-006 critical tail did not diagnose any real fault class: {critical_tail_classes}")

    # Single-dict What-If & TreeExplainer latency benchmark (1 warmup + 10 timed runs)
    whatif_sensors = mch6_recs[-1]["sensors"]
    whatif_feat_df = engineer_ai4i_features(whatif_sensors)
    whatif_scaled = scaler.transform(whatif_feat_df.to_numpy(dtype=np.float64))
    whatif_prob = float(binary_model.predict_proba(whatif_scaled)[0, 1])
    whatif_class = AI4I_CLASS_NAMES[int(mc_model.predict(whatif_scaled)[0])]
    if not (0.0 <= whatif_prob <= 1.0) or whatif_class not in AI4I_CLASS_NAMES:
        raise ValueError(f"Invalid Motor B What-If output: prob={whatif_prob}, class={whatif_class}")

    _ = explainer.shap_values(whatif_scaled)
    latencies_ms: list[float] = []
    top5: list[dict[str, Any]] = []
    for _ in range(10):
        t0 = time.perf_counter()
        raw_sv = explainer.shap_values(whatif_scaled)
        sv = normalize_shap_values(raw_sv, class_index=1)
        top5 = extract_top_shap_contributors(
            sv[0],
            feature_names=AI4I_FEATURE_COLS,
            feature_values=whatif_feat_df.to_numpy(dtype=np.float64)[0],
            top_k=5,
            label_map=AI4I_FEATURE_LABELS,
            higher_value_is_risk=True,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    if len(top5) != 5 or not all(np.isfinite(c["shap_value"]) for c in top5):
        raise ValueError("Invalid Motor B SHAP top-5 contributors.")
    avg_ms = float(np.mean(latencies_ms))
    max_ms = float(np.max(latencies_ms))
    if avg_ms >= 50.0:
        raise ValueError(f"Motor B TreeExplainer avg latency {avg_ms:.2f}ms >= 50ms limit.")

    return {
        "optimal_threshold": optimal_threshold,
        "mch004_mean_prob": round(mch4_mean_prob, 4),
        "mch005_max_prob": round(float(np.max(mch5_probs)), 4),
        "mch006_tail_max_prob": round(float(np.max(critical_tail_probs)), 4),
        "mch006_tail_fault_classes": detected_faults,
        "whatif_prob": round(whatif_prob, 4),
        "whatif_fault_class": whatif_class,
        "shap_avg_ms": round(avg_ms, 3),
        "shap_max_ms": round(max_ms, 3),
        "shap_top1": f"{top5[0]['feature']} ({top5[0]['direction']})",
    }


# =============================================================================
# 6. Six-Machine Fleet Simulator Contract Check
# =============================================================================


def check_fleet_simulator_contract(
    project_root: str | Path = PROJECT_ROOT,
    processed_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Verify combined 6-machine simulator fleet contract (MCH-001..MCH-006)."""
    _, _, _, p_dir, _ = _resolve_dirs(project_root=project_root, processed_dir=processed_dir)

    nasa_sim = _load_strict_json(p_dir / "nasa_sim_profiles.json")
    ai4i_sim = _load_strict_json(p_dir / "ai4i_sim_profiles.json")

    required_profile_keys = {
        "machine_id",
        "display_name",
        "source_type",
        "profile_type",
        "total_cycles",
        "records",
    }
    nasa_sensor_keys = set(nasa_sim["active_op_cols"]) | set(nasa_sim["active_sensor_cols"])
    ai4i_numeric_keys = {"air_temp", "process_temp", "rpm", "torque", "tool_wear"}
    ai4i_all_keys = ai4i_numeric_keys | {"type", "type_code"}

    all_profiles = list(nasa_sim["profiles"]) + list(ai4i_sim["profiles"])
    machine_ids: list[str] = []
    total_records = 0

    for prof in all_profiles:
        missing_keys = required_profile_keys - set(prof.keys())
        if missing_keys:
            raise ValueError(f"Profile {prof.get('machine_id')} missing keys: {sorted(missing_keys)}")

        mid = str(prof["machine_id"])
        src = str(prof["source_type"])
        recs = prof["records"]
        total_cycles = int(prof["total_cycles"])
        if len(recs) != total_cycles or total_cycles <= 0:
            raise ValueError(f"{mid}: len(records)={len(recs)} != total_cycles={total_cycles}.")

        expected_src = "nasa_rul" if mid in {"MCH-001", "MCH-002", "MCH-003"} else "ai4i_fault"
        if src != expected_src:
            raise ValueError(f"{mid}: source_type={src!r} != {expected_src!r}.")

        for expected_cycle, rec in enumerate(recs, start=1):
            if int(rec["cycle"]) != expected_cycle:
                raise ValueError(f"{mid}: expected cycle {expected_cycle}, got {rec['cycle']}.")
            sensors = rec.get("sensors")
            if not isinstance(sensors, dict):
                raise ValueError(f"{mid} cycle {expected_cycle}: sensors must be a dict.")

            if src == "nasa_rul":
                if set(sensors.keys()) != nasa_sensor_keys:
                    raise ValueError(f"{mid} cycle {expected_cycle}: NASA sensor keys mismatch.")
                for k, v in sensors.items():
                    if not isinstance(v, (int, float)) or not math.isfinite(float(v)):
                        raise ValueError(f"{mid} cycle {expected_cycle}: non-finite sensor '{k}'.")
            else:
                if set(sensors.keys()) != ai4i_all_keys:
                    raise ValueError(f"{mid} cycle {expected_cycle}: AI4I sensor keys mismatch.")
                if str(sensors["type"]).upper() not in {"L", "M", "H"}:
                    raise ValueError(f"{mid} cycle {expected_cycle}: invalid AI4I type {sensors['type']!r}.")
                if int(sensors["type_code"]) not in {0, 1, 2}:
                    raise ValueError(f"{mid} cycle {expected_cycle}: invalid type_code {sensors['type_code']!r}.")
                for k in ai4i_numeric_keys:
                    v = sensors[k]
                    if not isinstance(v, (int, float)) or not math.isfinite(float(v)):
                        raise ValueError(f"{mid} cycle {expected_cycle}: non-finite sensor '{k}'.")

        machine_ids.append(mid)
        total_records += len(recs)

    expected_fleet = ["MCH-001", "MCH-002", "MCH-003", "MCH-004", "MCH-005", "MCH-006"]
    if len(set(machine_ids)) != 6 or sorted(machine_ids) != expected_fleet:
        raise ValueError(f"Fleet machine IDs mismatch: {machine_ids} != {expected_fleet}.")

    return {
        "fleet_size": len(machine_ids),
        "machine_ids": machine_ids,
        "nasa_machines": ["MCH-001", "MCH-002", "MCH-003"],
        "ai4i_machines": ["MCH-004", "MCH-005", "MCH-006"],
        "total_records_verified": total_records,
    }


# =============================================================================
# Runner & CLI
# =============================================================================


def run_all_checks(
    project_root: str | Path = PROJECT_ROOT,
    models_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Execute all 6 read-only verification packages and aggregate structured results."""
    t_start = time.perf_counter()

    suite: list[tuple[str, Callable[[], dict[str, Any]]]] = [
        (
            "check_artifacts_exist",
            lambda: check_artifacts_exist(project_root=project_root, models_dir=models_dir),
        ),
        (
            "check_zero_data_leakage",
            lambda: check_zero_data_leakage(project_root=project_root, models_dir=models_dir),
        ),
        (
            "check_reports_and_cost_simulation",
            lambda: check_reports_and_cost_simulation(project_root=project_root),
        ),
        (
            "check_motor_a_live_and_whatif",
            lambda: check_motor_a_live_and_whatif(project_root=project_root, models_dir=models_dir),
        ),
        (
            "check_motor_b_live_and_whatif",
            lambda: check_motor_b_live_and_whatif(project_root=project_root, models_dir=models_dir),
        ),
        (
            "check_fleet_simulator_contract",
            lambda: check_fleet_simulator_contract(project_root=project_root),
        ),
    ]

    results: list[dict[str, Any]] = []
    passed_count = 0
    for name, fn in suite:
        c_t0 = time.perf_counter()
        try:
            details = fn()
            results.append(
                {
                    "name": name,
                    "passed": True,
                    "elapsed_ms": round((time.perf_counter() - c_t0) * 1000.0, 2),
                    "details": details,
                    "error": None,
                }
            )
            passed_count += 1
        except Exception as exc:  # noqa: BLE001
            results.append(
                {
                    "name": name,
                    "passed": False,
                    "elapsed_ms": round((time.perf_counter() - c_t0) * 1000.0, 2),
                    "details": {},
                    "error": f"{type(exc).__name__}: {exc}",
                }
            )

    total_count = len(suite)
    return {
        "passed": passed_count == total_count,
        "checks_passed": passed_count,
        "checks_total": total_count,
        "total_elapsed_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
        "checks": results,
    }


def _print_human_report(report: dict[str, Any]) -> None:
    print("=== ML Pipeline End-to-End Integration & Contract Verification ===")
    for item in report["checks"]:
        tag = "[PASS]" if item["passed"] else "[FAIL]"
        if item["passed"]:
            d = item["details"]
            if item["name"] == "check_artifacts_exist":
                summary = f"files={d['files_verified']} (models={d['models_count']}, reports={d['reports_count']}, processed={d['processed_count']}), size={d['total_size_kb']} KB"
            elif item["name"] == "check_zero_data_leakage":
                summary = f"NASA={d['nasa_train_units']}/{d['nasa_val_units']} (scaler_n={d['nasa_scaler_n']}), AI4I(scaler_n={d['ai4i_scaler_n']}, sim_udis={d['ai4i_sim_udis_unique']}, overlap={d['ai4i_train_val_overlap']})"
            elif item["name"] == "check_reports_and_cost_simulation":
                summary = f"NASA={d['nasa_best_model']}/{d['nasa_best_tree_model']}, AI4I={d['ai4i_best_binary_model']}/{d['ai4i_best_multiclass_model']}, opt_t={d['default_optimal_threshold']} (val_savings={d['default_val_savings_amount']:,.0f} / {d['default_val_savings_pct']}%)"
            elif item["name"] == "check_motor_a_live_and_whatif":
                summary = f"device={d['default_device']}, RUL={d['live_rul_default']}, SHAP_avg={d['shap_avg_ms']}ms (<50ms)"
            elif item["name"] == "check_motor_b_live_and_whatif":
                summary = f"MCH-004_mean={d['mch004_mean_prob']}, MCH-006_max={d['mch006_tail_max_prob']} {d['mch006_tail_fault_classes']}, SHAP_avg={d['shap_avg_ms']}ms (<50ms)"
            elif item["name"] == "check_fleet_simulator_contract":
                summary = f"fleet={d['fleet_size']} ({d['machine_ids'][0]}..{d['machine_ids'][-1]}), total_records={d['total_records_verified']}"
            else:
                summary = str(d)
            print(f"{tag} {item['name']} ({item['elapsed_ms']}ms): {summary}")
        else:
            print(f"{tag} {item['name']} ({item['elapsed_ms']}ms): {item['error']}")

    status_word = "PASSED" if report["passed"] else "FAILED"
    print(
        f"ML PIPELINE VERIFICATION: {status_word} "
        f"({report['checks_passed']}/{report['checks_total']}) "
        f"[{report['total_elapsed_ms']}ms]"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only ML integration, leakage, latency, and contract verification."
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit a single strict JSON object to stdout with no extra output.",
    )
    parser.add_argument(
        "--project-root",
        type=str,
        default=str(PROJECT_ROOT),
        help="Optional override for project root directory.",
    )
    parser.add_argument(
        "--models-dir",
        type=str,
        default=None,
        help="Optional override for ml/models directory (useful for fail-fast tests).",
    )
    args = parser.parse_args(argv)

    report = run_all_checks(
        project_root=args.project_root,
        models_dir=args.models_dir,
    )

    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False))
    else:
        _print_human_report(report)

    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
