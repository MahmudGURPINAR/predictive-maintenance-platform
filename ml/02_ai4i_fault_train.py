"""Motor B: AI4I 2020 Industrial Fault Diagnosis & Cost-Sensitive Optimization.

Trains and benchmarks 6 binary fault candidates (Random Forest, XGBoost, LightGBM
x class_weight/scale_pos_weight vs train-only SMOTE), optimizes maintenance cost
threshold on validation data (FN=50000, FP=1500), trains 3 five-class fault
classifiers (Normal, TWF, HDF, PWF, OSF), saves TreeExplainer & reports (preserving
metrics.json['nasa_rul']), and exports 3 unseen 15%-test simulator profiles.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

# Allow running both `python -m ml.02_ai4i_fault_train` and `python ml/02_ai4i_fault_train.py`
PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import joblib
import numpy as np
import pandas as pd
import shap
from imblearn.over_sampling import SMOTE
from lightgbm import LGBMClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight
from xgboost import XGBClassifier

from ml.utils.features import (
    AI4I_CLASS_NAMES,
    AI4I_CLASS_TO_IDX,
    AI4I_FEATURE_COLS,
    AI4I_FEATURE_LABELS,
    AI4I_TYPE_MAPPING,
    build_ai4i_targets,
    engineer_ai4i_features,
    load_ai4i_dataset,
    split_ai4i_stratified,
)
from ml.utils.metrics import (
    compute_cost_curve,
    evaluate_binary_classification,
    evaluate_multiclass_classification,
)

RANDOM_SEED: int = 42
DEFAULT_FN_COST: float = 50000.0
DEFAULT_FP_COST: float = 1500.0
RAW_SENSOR_KEYS: list[str] = [
    "type",
    "type_code",
    "air_temp",
    "process_temp",
    "rpm",
    "torque",
    "tool_wear",
]


def _build_feature_importance(
    binary_model: Any,
    feature_columns: list[str],
) -> list[dict[str, Any]]:
    raw = np.asarray(binary_model.feature_importances_, dtype=np.float64).reshape(-1)
    if raw.shape[0] != len(feature_columns):
        raise ValueError("feature_importances_ length does not match feature_columns.")
    raw = np.maximum(raw, 0.0)
    total = float(np.sum(raw))
    if total <= 0.0:
        raise ValueError("Binary model feature_importances_ sum is non-positive.")
    normalized = raw / total

    order = np.argsort(-normalized)
    return [
        {
            "feature": str(feature_columns[idx]),
            "label": str(AI4I_FEATURE_LABELS.get(feature_columns[idx], feature_columns[idx])),
            "importance": float(normalized[idx]),
        }
        for idx in order
    ]


def _sample_evenly_sorted(df: pd.DataFrame, count: int) -> pd.DataFrame:
    if len(df) < count:
        raise ValueError(f"Insufficient rows ({len(df)}) to select {count} unique records.")
    if len(df) == count:
        return df.copy()
    positions = np.linspace(0, len(df) - 1, count, dtype=int)
    # Guarantee strictly unique indices even for small margins
    if len(np.unique(positions)) != count:
        return df.iloc[:count].copy()
    return df.iloc[positions].copy()


def _row_to_sim_record(
    row: pd.Series,
    cycle: int,
    true_failure: int,
    true_fault_class: str,
) -> dict[str, Any]:
    type_str = str(row["Type"]).strip().upper()
    return {
        "cycle": int(cycle),
        "source_udi": int(row["UDI"]),
        "true_failure": int(true_failure),
        "true_fault_class": str(true_fault_class),
        "sensors": {
            "type": type_str,
            "type_code": int(AI4I_TYPE_MAPPING[type_str]),
            "air_temp": float(row["Air temperature [K]"]),
            "process_temp": float(row["Process temperature [K]"]),
            "rpm": float(row["Rotational speed [rpm]"]),
            "torque": float(row["Torque [Nm]"]),
            "tool_wear": float(row["Tool wear [min]"]),
        },
    }


def _export_ai4i_sim_profiles(
    test_df: pd.DataFrame,
    y_test_bin: pd.Series,
    y_test_mc: pd.Series,
    output_path: Path,
) -> None:
    """Build 3 unseen 120-cycle industrial profiles strictly from 15% test_df rows."""
    work = test_df.copy()
    work["_y_bin"] = y_test_bin.to_numpy(dtype=np.int64)
    work["_y_mc"] = y_test_mc.to_numpy(dtype=np.int64)
    work["_wear_torque"] = work["Tool wear [min]"] * work["Torque [Nm]"]

    idx_to_class = {idx: name for idx, name in enumerate(AI4I_CLASS_NAMES)}
    used_udis: set[int] = set()

    # 1) MCH-004 (healthy): 120 Normal rows with tool_wear < 120, ascending wear trend
    normal_low = (
        work[(work["_y_bin"] == 0) & (work["Tool wear [min]"] < 120)]
        .sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    )
    mch4_df = _sample_evenly_sorted(normal_low, 120)
    used_udis.update(int(u) for u in mch4_df["UDI"].tolist())

    # 2) MCH-005 (degrading): 60 low-wear Normal -> 45 high-wear Normal (>=180) -> 15 real TWF/HDF failures
    rem_low_5 = (
        work[
            (work["_y_bin"] == 0)
            & (work["Tool wear [min]"] < 120)
            & (~work["UDI"].isin(used_udis))
        ]
        .sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    )
    mch5_low = _sample_evenly_sorted(rem_low_5, 60)
    used_udis.update(int(u) for u in mch5_low["UDI"].tolist())

    high_wear_norm = (
        work[
            (work["_y_bin"] == 0)
            & (work["Tool wear [min]"] >= 180)
            & (~work["UDI"].isin(used_udis))
        ]
        .sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    )
    mch5_high = _sample_evenly_sorted(high_wear_norm, 45)
    used_udis.update(int(u) for u in mch5_high["UDI"].tolist())

    twf_idx = AI4I_CLASS_TO_IDX["TWF"]
    hdf_idx = AI4I_CLASS_TO_IDX["HDF"]
    twf_rows = work[work["_y_mc"] == twf_idx].sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    hdf_rows = work[work["_y_mc"] == hdf_idx].sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    # Take 4 TWF + 11 HDF = 15 rows for MCH-005, leaving 3 TWF + 5 HDF + 14 PWF + 12 OSF = 34 for MCH-006
    n_twf_5 = min(4, max(1, len(twf_rows) // 2))
    n_hdf_5 = 15 - n_twf_5
    mch5_fail = pd.concat([twf_rows.iloc[:n_twf_5], hdf_rows.iloc[:n_hdf_5]], axis=0)
    mch5_fail = mch5_fail.sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    used_udis.update(int(u) for u in mch5_fail["UDI"].tolist())
    mch5_df = pd.concat([mch5_low, mch5_high, mch5_fail], axis=0)

    # 3) MCH-006 (critical): 50 Normal -> 36 high-load/wear Normal -> 34 real PWF/OSF/HDF/TWF failures
    rem_norm_6 = (
        work[
            (work["_y_bin"] == 0)
            & (work["Tool wear [min]"] < 120)
            & (~work["UDI"].isin(used_udis))
        ]
        .sort_values(["Tool wear [min]", "UDI"], kind="mergesort")
    )
    mch6_low = _sample_evenly_sorted(rem_norm_6, 50)
    used_udis.update(int(u) for u in mch6_low["UDI"].tolist())

    rem_high_6 = (
        work[
            (work["_y_bin"] == 0)
            & ((work["Tool wear [min]"] >= 180) | (work["Torque [Nm]"] >= 50.0))
            & (~work["UDI"].isin(used_udis))
        ]
        .sort_values(["_wear_torque", "UDI"], kind="mergesort")
    )
    mch6_high = _sample_evenly_sorted(rem_high_6, 36)
    used_udis.update(int(u) for u in mch6_high["UDI"].tolist())

    rem_failures = (
        work[(work["_y_mc"] > 0) & (~work["UDI"].isin(used_udis))]
        .sort_values(["_wear_torque", "Torque [Nm]", "UDI"], kind="mergesort")
    )
    if len(rem_failures) < 34:
        raise ValueError(f"Expected at least 34 remaining labeled test failures, got {len(rem_failures)}.")
    mch6_fail = rem_failures.iloc[:34].copy()
    used_udis.update(int(u) for u in mch6_fail["UDI"].tolist())
    mch6_df = pd.concat([mch6_low, mch6_high, mch6_fail], axis=0)

    # Verify all 4 fault classes appear in MCH-006
    mch6_fault_classes = {idx_to_class[int(c)] for c in mch6_fail["_y_mc"].unique()}
    expected_faults = {"TWF", "HDF", "PWF", "OSF"}
    if not expected_faults.issubset(mch6_fault_classes):
        raise RuntimeError(
            f"MCH-006 missing fault classes: {expected_faults - mch6_fault_classes}"
        )

    profile_defs = [
        ("MCH-004", "CNC Freze Tezgahı #1 (Stabil)", "healthy", mch4_df),
        ("MCH-005", "Hidrolik Pres #2 (Aşınma / Isıl Risk)", "degrading", mch5_df),
        ("MCH-006", "Ağır Torna Tezgahı #3 (Kritik Yük)", "critical", mch6_df),
    ]

    test_udi_set = set(int(u) for u in test_df["UDI"].tolist())
    profiles: list[dict[str, Any]] = []
    for machine_id, display_name, profile_type, pdf in profile_defs:
        if len(pdf) != 120:
            raise RuntimeError(f"{machine_id} expected 120 records, got {len(pdf)}.")
        records: list[dict[str, Any]] = []
        for cyc, (_, row) in enumerate(pdf.iterrows(), start=1):
            udi = int(row["UDI"])
            if udi not in test_udi_set:
                raise RuntimeError(f"Leakage detected: UDI {udi} not in unseen test_df!")
            y_bin_val = int(row["_y_bin"])
            y_mc_val = int(row["_y_mc"])
            fault_label = idx_to_class.get(y_mc_val, "Normal" if y_bin_val == 0 else "Unknown")
            records.append(_row_to_sim_record(row, cyc, y_bin_val, fault_label))

        profiles.append(
            {
                "machine_id": machine_id,
                "display_name": display_name,
                "source_type": "ai4i_fault",
                "profile_type": profile_type,
                "total_cycles": len(records),
                "records": records,
            }
        )

    payload = {
        "source": "ai4i2020.csv (unseen 15% test split)",
        "raw_sensor_keys": list(RAW_SENSOR_KEYS),
        "profiles": profiles,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def _update_metrics_report(report_path: Path, ai4i_report: dict[str, Any]) -> None:
    report_path.parent.mkdir(parents=True, exist_ok=True)
    if report_path.is_file():
        existing = json.loads(report_path.read_text(encoding="utf-8"))
        if not isinstance(existing, dict):
            existing = {}
    else:
        existing = {}

    # Preserve existing keys (especially "nasa_rul") untouched
    existing["ai4i_fault"] = ai4i_report
    report_path.write_text(
        json.dumps(existing, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def main() -> None:
    raw_dir = PROJECT_ROOT / "data" / "raw"
    models_dir = PROJECT_ROOT / "ml" / "models"
    reports_dir = PROJECT_ROOT / "ml" / "reports"
    processed_dir = PROJECT_ROOT / "data" / "processed"
    models_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)

    print("=== [Motor B] AI4I 2020 Fault Diagnosis & Cost Optimization Pipeline ===")

    # 1. Load & stratified 70/15/15 split
    df = load_ai4i_dataset(raw_dir)
    train_df, val_df, test_df = split_ai4i_stratified(
        df,
        val_size=0.15,
        test_size=0.15,
        random_state=RANDOM_SEED,
    )
    print(f"Split sizes: train={len(train_df)}, val={len(val_df)}, test={len(test_df)}")

    # 2. Separate feature engineering & targets per split
    x_train_df = engineer_ai4i_features(train_df)
    x_val_df = engineer_ai4i_features(val_df)
    x_test_df = engineer_ai4i_features(test_df)

    y_train_bin, y_train_mc, train_mc_mask = build_ai4i_targets(train_df)
    y_val_bin, y_val_mc, val_mc_mask = build_ai4i_targets(val_df)
    y_test_bin, y_test_mc, test_mc_mask = build_ai4i_targets(test_df)

    # 3. Train-only StandardScaler fit_transform (float64 ndarray throughout)
    scaler = StandardScaler()
    x_train_scaled = scaler.fit_transform(x_train_df.to_numpy(dtype=np.float64))
    x_val_scaled = scaler.transform(x_val_df.to_numpy(dtype=np.float64))
    x_test_scaled = scaler.transform(x_test_df.to_numpy(dtype=np.float64))
    if int(scaler.n_samples_seen_) != len(train_df):
        raise RuntimeError(
            f"Scaler n_samples_seen_={scaler.n_samples_seen_} != {len(train_df)}"
        )

    y_train_bin_np = y_train_bin.to_numpy(dtype=np.int64)
    y_val_bin_np = y_val_bin.to_numpy(dtype=np.int64)
    y_test_bin_np = y_test_bin.to_numpy(dtype=np.int64)

    # 4. Train-only SMOTE for binary imbalance benchmark
    smote = SMOTE(random_state=RANDOM_SEED)
    x_train_smote, y_train_bin_smote = smote.fit_resample(x_train_scaled, y_train_bin_np)
    x_train_smote = np.asarray(x_train_smote, dtype=np.float64)
    y_train_bin_smote = np.asarray(y_train_bin_smote, dtype=np.int64)
    print(
        f"Binary Train distribution: raw={np.bincount(y_train_bin_np).tolist()}, "
        f"SMOTE={np.bincount(y_train_bin_smote).tolist()}"
    )

    # 5. Task 1: Binary classification (6 candidates: 3 tree families x 2 strategies)
    neg_pos_ratio = float(
        (y_train_bin_np == 0).sum() / max(1, int((y_train_bin_np == 1).sum()))
    )
    binary_specs: list[dict[str, Any]] = [
        {
            "model_key": "random_forest_weighted",
            "display_name": "Random Forest (Class Weight)",
            "model_family": "random_forest",
            "imbalance_strategy": "class_weight",
            "use_smote": False,
            "estimator": RandomForestClassifier(
                n_estimators=300,
                max_depth=16,
                min_samples_leaf=2,
                class_weight="balanced",
                n_jobs=-1,
                random_state=RANDOM_SEED,
            ),
        },
        {
            "model_key": "random_forest_smote",
            "display_name": "Random Forest (SMOTE)",
            "model_family": "random_forest",
            "imbalance_strategy": "smote",
            "use_smote": True,
            "estimator": RandomForestClassifier(
                n_estimators=300,
                max_depth=16,
                min_samples_leaf=2,
                n_jobs=-1,
                random_state=RANDOM_SEED,
            ),
        },
        {
            "model_key": "xgboost_weighted",
            "display_name": "XGBoost (Scale Pos Weight)",
            "model_family": "xgboost",
            "imbalance_strategy": "scale_pos_weight",
            "use_smote": False,
            "estimator": XGBClassifier(
                n_estimators=300,
                learning_rate=0.05,
                max_depth=5,
                subsample=0.8,
                colsample_bytree=0.8,
                scale_pos_weight=neg_pos_ratio,
                eval_metric="logloss",
                tree_method="hist",
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
        {
            "model_key": "xgboost_smote",
            "display_name": "XGBoost (SMOTE)",
            "model_family": "xgboost",
            "imbalance_strategy": "smote",
            "use_smote": True,
            "estimator": XGBClassifier(
                n_estimators=300,
                learning_rate=0.05,
                max_depth=5,
                subsample=0.8,
                colsample_bytree=0.8,
                eval_metric="logloss",
                tree_method="hist",
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
        {
            "model_key": "lightgbm_weighted",
            "display_name": "LightGBM (Class Weight)",
            "model_family": "lightgbm",
            "imbalance_strategy": "class_weight",
            "use_smote": False,
            "estimator": LGBMClassifier(
                n_estimators=300,
                learning_rate=0.05,
                num_leaves=31,
                subsample=0.8,
                colsample_bytree=0.8,
                class_weight="balanced",
                random_state=RANDOM_SEED,
                n_jobs=-1,
                verbose=-1,
            ),
        },
        {
            "model_key": "lightgbm_smote",
            "display_name": "LightGBM (SMOTE)",
            "model_family": "lightgbm",
            "imbalance_strategy": "smote",
            "use_smote": True,
            "estimator": LGBMClassifier(
                n_estimators=300,
                learning_rate=0.05,
                num_leaves=31,
                subsample=0.8,
                colsample_bytree=0.8,
                random_state=RANDOM_SEED,
                n_jobs=-1,
                verbose=-1,
            ),
        },
    ]

    binary_comparison: list[dict[str, Any]] = []
    trained_binary: dict[str, Any] = {}
    val_probas: dict[str, np.ndarray] = {}

    print("--- Task 1: Binary Fault Classification (6 candidates, Val 1500 selection) ---")
    for spec in binary_specs:
        key = spec["model_key"]
        est = spec["estimator"]
        x_fit = x_train_smote if spec["use_smote"] else x_train_scaled
        y_fit = y_train_bin_smote if spec["use_smote"] else y_train_bin_np

        t0 = time.perf_counter()
        est.fit(x_fit, y_fit)
        train_time = float(time.perf_counter() - t0)

        v_proba = np.asarray(est.predict_proba(x_val_scaled)[:, 1], dtype=np.float64)
        v_metrics = evaluate_binary_classification(y_val_bin_np, v_proba, threshold=0.50)
        v_cost = compute_cost_curve(
            y_val_bin_np,
            v_proba,
            fn_cost=DEFAULT_FN_COST,
            fp_cost=DEFAULT_FP_COST,
            t_min=0.05,
            t_max=0.95,
            step=0.01,
        )

        trained_binary[key] = est
        val_probas[key] = v_proba
        binary_comparison.append(
            {
                "model_key": key,
                "display_name": spec["display_name"],
                "model_family": spec["model_family"],
                "imbalance_strategy": spec["imbalance_strategy"],
                "val_metrics": v_metrics,
                "val_optimal_threshold": float(v_cost["optimal_threshold"]),
                "val_optimal_cost": float(v_cost["optimal_cost"]),
                "train_time_sec": round(train_time, 4),
            }
        )
        print(
            f"  {key:24s} | val_f1={v_metrics['f1']:.4f}, recall={v_metrics['recall']:.4f}, "
            f"roc_auc={v_metrics['roc_auc']:.4f}, opt_t={v_cost['optimal_threshold']:.2f}, "
            f"opt_cost={v_cost['optimal_cost']:,.0f}, time={train_time:.2f}s"
        )

    # Validation-only selection: highest val f1, then highest val roc_auc, then lowest val_optimal_cost
    best_bin_entry = max(
        binary_comparison,
        key=lambda e: (
            float(e["val_metrics"]["f1"]),
            float(e["val_metrics"]["roc_auc"]),
            -float(e["val_optimal_cost"]),
        ),
    )
    best_binary_key = str(best_bin_entry["model_key"])
    best_binary_strategy = str(best_bin_entry["imbalance_strategy"])
    best_binary_model = trained_binary[best_binary_key]
    best_val_proba = val_probas[best_binary_key]

    # Validation-only cost-sensitive threshold optimization
    val_cost_curve = compute_cost_curve(
        y_val_bin_np,
        best_val_proba,
        fn_cost=DEFAULT_FN_COST,
        fp_cost=DEFAULT_FP_COST,
        t_min=0.05,
        t_max=0.95,
        step=0.01,
    )
    optimal_threshold = float(val_cost_curve["optimal_threshold"])
    print(
        f"Selected best_binary_model={best_binary_key} | "
        f"val_optimal_threshold={optimal_threshold:.2f}, "
        f"val_baseline_cost={val_cost_curve['baseline_cost']:,.0f}, "
        f"val_optimal_cost={val_cost_curve['optimal_cost']:,.0f}, "
        f"val_savings={val_cost_curve['savings_amount']:,.0f} ({val_cost_curve['savings_pct']:.1f}%)"
    )

    # Frozen unseen Test (1500) evaluation at 0.50 and optimal_threshold
    test_proba = np.asarray(
        best_binary_model.predict_proba(x_test_scaled)[:, 1], dtype=np.float64
    )
    test_bin_050 = evaluate_binary_classification(y_test_bin_np, test_proba, threshold=0.50)
    test_cost_050 = float(
        test_bin_050["fn"] * DEFAULT_FN_COST + test_bin_050["fp"] * DEFAULT_FP_COST
    )
    test_bin_050["test_cost"] = test_cost_050

    test_bin_opt = evaluate_binary_classification(
        y_test_bin_np, test_proba, threshold=optimal_threshold
    )
    test_cost_opt = float(
        test_bin_opt["fn"] * DEFAULT_FN_COST + test_bin_opt["fp"] * DEFAULT_FP_COST
    )
    test_savings_amount = float(test_cost_050 - test_cost_opt)
    test_savings_pct = (
        float((test_savings_amount / test_cost_050) * 100.0) if test_cost_050 > 0.0 else 0.0
    )
    test_bin_opt["test_cost"] = test_cost_opt
    test_bin_opt["test_savings_amount"] = test_savings_amount
    test_bin_opt["test_savings_pct"] = test_savings_pct

    print(
        f"Unseen Test (1500) @0.50: f1={test_bin_050['f1']:.4f}, recall={test_bin_050['recall']:.4f}, "
        f"roc_auc={test_bin_050['roc_auc']:.4f}, cost={test_cost_050:,.0f}"
    )
    print(
        f"Unseen Test (1500) @{optimal_threshold:.2f}: f1={test_bin_opt['f1']:.4f}, "
        f"recall={test_bin_opt['recall']:.4f}, cost={test_cost_opt:,.0f}, "
        f"savings={test_savings_amount:,.0f} ({test_savings_pct:.1f}%)"
    )

    # 6. Task 2: 5-class fault diagnosis (exclude 9 anomalous rows via multiclass_valid_mask)
    tr_mask_np = train_mc_mask.to_numpy(dtype=bool)
    va_mask_np = val_mc_mask.to_numpy(dtype=bool)
    te_mask_np = test_mc_mask.to_numpy(dtype=bool)

    x_train_mc = x_train_scaled[tr_mask_np]
    y_train_mc_np = y_train_mc.to_numpy(dtype=np.int64)[tr_mask_np]
    x_val_mc = x_val_scaled[va_mask_np]
    y_val_mc_np = y_val_mc.to_numpy(dtype=np.int64)[va_mask_np]
    x_test_mc = x_test_scaled[te_mask_np]
    y_test_mc_np = y_test_mc.to_numpy(dtype=np.int64)[te_mask_np]

    print(
        f"--- Task 2: 5-Class Fault Diagnosis "
        f"(train={len(y_train_mc_np)}, val={len(y_val_mc_np)}, test={len(y_test_mc_np)}) ---"
    )
    xgb_sample_weights = compute_sample_weight("balanced", y_train_mc_np)

    mc_specs: list[dict[str, Any]] = [
        {
            "model_key": "random_forest_mc",
            "display_name": "Random Forest (5-Class)",
            "use_sample_weight": False,
            "estimator": RandomForestClassifier(
                n_estimators=300,
                max_depth=16,
                min_samples_leaf=2,
                class_weight="balanced",
                n_jobs=-1,
                random_state=RANDOM_SEED,
            ),
        },
        {
            "model_key": "xgboost_mc",
            "display_name": "XGBoost (5-Class)",
            "use_sample_weight": True,
            "estimator": XGBClassifier(
                n_estimators=300,
                learning_rate=0.05,
                max_depth=5,
                subsample=0.8,
                colsample_bytree=0.8,
                objective="multi:softprob",
                num_class=5,
                eval_metric="mlogloss",
                tree_method="hist",
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
        {
            "model_key": "lightgbm_mc",
            "display_name": "LightGBM (5-Class)",
            "use_sample_weight": False,
            "estimator": LGBMClassifier(
                n_estimators=300,
                learning_rate=0.05,
                num_leaves=31,
                subsample=0.8,
                colsample_bytree=0.8,
                class_weight="balanced",
                objective="multiclass",
                num_class=5,
                random_state=RANDOM_SEED,
                n_jobs=-1,
                verbose=-1,
            ),
        },
    ]

    mc_comparison: list[dict[str, Any]] = []
    trained_mc: dict[str, Any] = {}

    for spec in mc_specs:
        key = spec["model_key"]
        est = spec["estimator"]
        t0 = time.perf_counter()
        if spec["use_sample_weight"]:
            est.fit(x_train_mc, y_train_mc_np, sample_weight=xgb_sample_weights)
        else:
            est.fit(x_train_mc, y_train_mc_np)
        train_time = float(time.perf_counter() - t0)

        val_pred = np.asarray(est.predict(x_val_mc), dtype=np.int64).reshape(-1)
        val_mc_metrics = evaluate_multiclass_classification(
            y_val_mc_np, val_pred, class_names=AI4I_CLASS_NAMES
        )
        trained_mc[key] = est
        mc_comparison.append(
            {
                "model_key": key,
                "display_name": spec["display_name"],
                "val_macro_f1": float(val_mc_metrics["macro_f1"]),
                "val_weighted_f1": float(val_mc_metrics["weighted_f1"]),
                "val_macro_recall": float(val_mc_metrics["macro_recall"]),
                "val_accuracy": float(val_mc_metrics["accuracy"]),
                "train_time_sec": round(train_time, 4),
            }
        )
        print(
            f"  {key:18s} | val_macro_f1={val_mc_metrics['macro_f1']:.4f}, "
            f"weighted_f1={val_mc_metrics['weighted_f1']:.4f}, "
            f"acc={val_mc_metrics['accuracy']:.4f}, time={train_time:.2f}s"
        )

    best_mc_entry = max(
        mc_comparison,
        key=lambda e: (float(e["val_macro_f1"]), float(e["val_weighted_f1"])),
    )
    best_mc_key = str(best_mc_entry["model_key"])
    best_mc_model = trained_mc[best_mc_key]

    test_mc_pred = np.asarray(best_mc_model.predict(x_test_mc), dtype=np.int64).reshape(-1)
    mc_test_metrics = evaluate_multiclass_classification(
        y_test_mc_np, test_mc_pred, class_names=AI4I_CLASS_NAMES
    )
    print(
        f"Selected best_multiclass_model={best_mc_key} | "
        f"Test (1498): macro_f1={mc_test_metrics['macro_f1']:.4f}, "
        f"weighted_f1={mc_test_metrics['weighted_f1']:.4f}, "
        f"accuracy={mc_test_metrics['accuracy']:.4f}"
    )

    # 7. Persist models, scaler, TreeExplainer, and metadata
    scaler_path = models_dir / "ai4i_scaler.joblib"
    binary_path = models_dir / "ai4i_binary_model.joblib"
    mc_path = models_dir / "ai4i_multiclass_model.joblib"
    explainer_path = models_dir / "ai4i_tree_explainer.joblib"
    metadata_path = models_dir / "ai4i_metadata.json"

    joblib.dump(scaler, scaler_path)
    joblib.dump(best_binary_model, binary_path)
    joblib.dump(best_mc_model, mc_path)

    print(f"Building shap.TreeExplainer for {best_binary_key}...")
    tree_explainer = shap.TreeExplainer(best_binary_model)
    joblib.dump(tree_explainer, explainer_path)

    test_udis_sorted = sorted(int(u) for u in test_df["UDI"].tolist())
    metadata = {
        "best_binary_model_name": best_binary_key,
        "best_binary_strategy": best_binary_strategy,
        "best_multiclass_model_name": best_mc_key,
        "binary_model_path": "ml/models/ai4i_binary_model.joblib",
        "multiclass_model_path": "ml/models/ai4i_multiclass_model.joblib",
        "explainer_path": "ml/models/ai4i_tree_explainer.joblib",
        "scaler_path": "ml/models/ai4i_scaler.joblib",
        "feature_columns": list(AI4I_FEATURE_COLS),
        "type_mapping": dict(AI4I_TYPE_MAPPING),
        "class_names": list(AI4I_CLASS_NAMES),
        "optimal_threshold": optimal_threshold,
        "default_fn_cost": float(DEFAULT_FN_COST),
        "default_fp_cost": float(DEFAULT_FP_COST),
        "split_counts": {
            "train": int(len(train_df)),
            "val": int(len(val_df)),
            "test": int(len(test_df)),
        },
        "train_udis_count": int(len(train_df)),
        "val_udis_count": int(len(val_df)),
        "test_udis": test_udis_sorted,
    }
    metadata_path.write_text(
        json.dumps(metadata, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    # 8. Write reports: metrics.json (preserving nasa_rul), cost_curve.json, confusion_matrices.json
    feature_importance = _build_feature_importance(best_binary_model, AI4I_FEATURE_COLS)
    ai4i_metrics_report = {
        "best_binary_model": best_binary_key,
        "best_binary_strategy": best_binary_strategy,
        "best_multiclass_model": best_mc_key,
        "selection_metric_binary": "val_f1",
        "selection_metric_multiclass": "val_macro_f1",
        "optimal_threshold": optimal_threshold,
        "n_features": int(len(AI4I_FEATURE_COLS)),
        "split_counts": {
            "train": int(len(train_df)),
            "val": int(len(val_df)),
            "test": int(len(test_df)),
        },
        "binary_comparison": binary_comparison,
        "binary_test_metrics_default_050": test_bin_050,
        "binary_test_metrics_optimal": test_bin_opt,
        "multiclass_comparison": mc_comparison,
        "multiclass_test_metrics": mc_test_metrics,
        "feature_importance": feature_importance,
    }
    _update_metrics_report(reports_dir / "metrics.json", ai4i_metrics_report)

    cost_curve_payload = {
        **val_cost_curve,
        "model_name": best_binary_key,
        "validation_y_true": [int(v) for v in y_val_bin_np.tolist()],
        "validation_y_proba": [float(v) for v in best_val_proba.tolist()],
    }
    (reports_dir / "cost_curve.json").write_text(
        json.dumps(cost_curve_payload, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    confusion_payload = {
        "binary_default_050": {
            "threshold": 0.5,
            "labels": ["Normal", "Failure"],
            "matrix": test_bin_050["confusion_matrix"],
        },
        "binary_optimal": {
            "threshold": optimal_threshold,
            "labels": ["Normal", "Failure"],
            "matrix": test_bin_opt["confusion_matrix"],
        },
        "multiclass_5": {
            "labels": list(AI4I_CLASS_NAMES),
            "matrix": mc_test_metrics["confusion_matrix"],
        },
    }
    (reports_dir / "confusion_matrices.json").write_text(
        json.dumps(confusion_payload, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    # 9. Export 3 unseen 15% test simulator profiles (MCH-004..MCH-006)
    _export_ai4i_sim_profiles(
        test_df=test_df,
        y_test_bin=y_test_bin,
        y_test_mc=y_test_mc,
        output_path=processed_dir / "ai4i_sim_profiles.json",
    )

    print("=== [Motor B] Training & artifact export completed successfully! ===")


if __name__ == "__main__":
    main()
