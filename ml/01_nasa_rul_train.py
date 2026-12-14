"""Motor A: NASA C-MAPSS FD001 Remaining Useful Life (RUL) Training Pipeline.

Trains and benchmarks 4 real models (Random Forest, XGBoost, LightGBM, PyTorch LSTM)
with strict unit-based splitting, train-only preprocessing, TreeExplainer artifact
persistence, and unseen test_FD001 simulator profile generation.
"""

from __future__ import annotations

import copy
import json
import sys
import time
from pathlib import Path
from typing import Any

# Allow running both `python -m ml.01_nasa_rul_train` and `python ml/01_nasa_rul_train.py`
PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import joblib
import numpy as np
import shap
import torch
import torch.nn as nn
from lightgbm import LGBMRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader, TensorDataset
from xgboost import XGBRegressor

from ml.utils.features import (
    NASA_RAW_OP_COLS,
    NASA_RAW_SENSOR_COLS,
    NASA_RUL_CAP,
    NASA_SENSOR_LABELS,
    add_nasa_rolling_features,
    build_nasa_sequences,
    compute_nasa_test_rul,
    compute_nasa_train_rul,
    detect_constant_columns,
    get_nasa_feature_columns,
    load_nasa_fd001,
    split_nasa_by_unit,
)
from ml.utils.lstm_model import (
    NASALSTMRegressor,
    predict_nasa_lstm,
    save_nasa_lstm_checkpoint,
)
from ml.utils.metrics import compute_rmse, evaluate_rul_predictions

RANDOM_SEED: int = 42
SEQ_LEN: int = 20
LSTM_HIDDEN_DIM: int = 64
LSTM_NUM_LAYERS: int = 2
LSTM_DROPOUT: float = 0.2
LSTM_BATCH_SIZE: int = 128
LSTM_MAX_EPOCHS: int = 40
LSTM_EARLY_STOPPING_PATIENCE: int = 8

SIM_PROFILE_SPECS: list[dict[str, Any]] = [
    {
        "machine_id": "MCH-001",
        "profile_type": "healthy",
        "display_name": "Türbin Motoru #1 (Sağlıklı)",
        "test_unit_id": 12,
    },
    {
        "machine_id": "MCH-002",
        "profile_type": "degrading",
        "display_name": "Türbin Motoru #2 (Yavaş Aşınan)",
        "test_unit_id": 17,
    },
    {
        "machine_id": "MCH-003",
        "profile_type": "critical",
        "display_name": "Türbin Motoru #3 (Kritik)",
        "test_unit_id": 34,
    },
]


def _format_nasa_feature_label(col: str) -> str:
    """Derive human-readable Turkish label for raw and rolling NASA features."""
    if col in NASA_SENSOR_LABELS:
        return NASA_SENSOR_LABELS[col]

    suffix_map = (
        ("_roll_mean_5", "5 Döngü Ort."),
        ("_roll_std_5", "5 Döngü Std."),
        ("_roll_mean_20", "20 Döngü Ort."),
        ("_roll_std_20", "20 Döngü Std."),
        ("_delta_1", "1 Adım Değişim"),
        ("_trend_20", "20 Döngü Trend"),
    )
    for suffix, tag in suffix_map:
        if col.endswith(suffix):
            base = col[: -len(suffix)]
            base_label = NASA_SENSOR_LABELS.get(base, base)
            return f"{base_label} — {tag}"
    return col


def _train_pytorch_lstm(
    x_train_seq: np.ndarray,
    y_train_seq: np.ndarray,
    x_val_seq: np.ndarray,
    y_val_seq: np.ndarray,
    device: torch.device,
) -> tuple[NASALSTMRegressor, float, int]:
    """Train NASALSTMRegressor with ReduceLROnPlateau, grad clipping, and early stopping."""
    np.random.seed(RANDOM_SEED)
    torch.manual_seed(RANDOM_SEED)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(RANDOM_SEED)

    model = NASALSTMRegressor(
        input_dim=int(x_train_seq.shape[2]),
        hidden_dim=LSTM_HIDDEN_DIM,
        num_layers=LSTM_NUM_LAYERS,
        dropout=LSTM_DROPOUT,
    ).to(device)

    train_dataset = TensorDataset(
        torch.from_numpy(x_train_seq),
        torch.from_numpy(y_train_seq),
    )
    generator = torch.Generator()
    generator.manual_seed(RANDOM_SEED)
    train_loader = DataLoader(
        train_dataset,
        batch_size=LSTM_BATCH_SIZE,
        shuffle=True,
        generator=generator,
    )

    criterion = nn.MSELoss()
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
        optimizer,
        mode="min",
        patience=3,
        factor=0.5,
    )

    best_val_rmse = float("inf")
    best_state: dict[str, torch.Tensor] | None = None
    best_epoch = 0
    epochs_no_improve = 0

    t0 = time.perf_counter()
    # On Windows + PyTorch cu126, cuDNN RNN dropout backward triggers a native
    # 0xC0000409 DLL teardown fault on exit; native CUDA kernels avoid it cleanly.
    with torch.backends.cudnn.flags(enabled=False):
        for epoch in range(1, LSTM_MAX_EPOCHS + 1):
            model.train()
            for xb, yb in train_loader:
                xb = xb.to(device)
                yb = yb.to(device)
                optimizer.zero_grad(set_to_none=True)
                preds = model(xb)
                loss = criterion(preds, yb)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
                optimizer.step()

            val_preds = predict_nasa_lstm(
                model,
                x_val_seq,
                device=device,
                batch_size=256,
                rul_cap=float(NASA_RUL_CAP),
            )
            val_rmse = compute_rmse(y_val_seq, val_preds)
            scheduler.step(val_rmse)

            if val_rmse < best_val_rmse - 1e-6:
                best_val_rmse = val_rmse
                best_epoch = epoch
                best_state = {
                    k: v.detach().cpu().clone() for k, v in model.state_dict().items()
                }
                epochs_no_improve = 0
            else:
                epochs_no_improve += 1

            if epoch == 1 or epoch % 5 == 0 or epochs_no_improve == 0:
                lr_now = optimizer.param_groups[0]["lr"]
                print(
                    f"  [LSTM] Epoch {epoch:02d}/{LSTM_MAX_EPOCHS} | "
                    f"val_rmse={val_rmse:.4f} | best={best_val_rmse:.4f} | lr={lr_now:.6f}"
                )

            if epochs_no_improve >= LSTM_EARLY_STOPPING_PATIENCE:
                print(f"  [LSTM] Early stopping triggered at epoch {epoch} (best={best_epoch}).")
                break

    train_time = float(time.perf_counter() - t0)
    if best_state is None:
        raise RuntimeError("LSTM training failed to produce a valid checkpoint.")

    model.load_state_dict(copy.deepcopy(best_state))
    model.to(device)
    model.eval()
    return model, train_time, best_epoch


def _build_feature_importance_top20(
    tree_model: Any,
    feature_columns: list[str],
) -> list[dict[str, Any]]:
    raw = np.asarray(tree_model.feature_importances_, dtype=np.float64).reshape(-1)
    if raw.shape[0] != len(feature_columns):
        raise ValueError("feature_importances_ length does not match feature_columns.")
    raw = np.maximum(raw, 0.0)
    total = float(np.sum(raw))
    if total <= 0.0:
        raise ValueError("Tree model feature_importances_ sum is non-positive.")
    normalized = raw / total

    top_indices = np.argsort(-normalized)[:20]
    return [
        {
            "feature": str(feature_columns[idx]),
            "label": _format_nasa_feature_label(str(feature_columns[idx])),
            "importance": float(normalized[idx]),
        }
        for idx in top_indices
    ]


def _export_nasa_sim_profiles(
    test_with_rul: Any,
    active_op_cols: list[str],
    active_sensor_cols: list[str],
    output_path: Path,
) -> None:
    """Export 3 unseen test_FD001 turbine profiles (MCH-001..MCH-003) for live simulator."""
    active_raw_cols = list(active_op_cols) + list(active_sensor_cols)
    profiles: list[dict[str, Any]] = []

    for spec in SIM_PROFILE_SPECS:
        uid = int(spec["test_unit_id"])
        unit_df = (
            test_with_rul[test_with_rul["unit_id"] == uid]
            .sort_values("cycle", kind="mergesort")
            .reset_index(drop=True)
        )
        if unit_df.empty:
            raise ValueError(f"Unseen test_unit_id={uid} not found in test_FD001.txt.")

        records: list[dict[str, Any]] = []
        for row in unit_df.itertuples(index=False):
            sensors = {col: float(getattr(row, col)) for col in active_raw_cols}
            records.append(
                {
                    "cycle": int(row.cycle),
                    "true_rul": float(row.RUL),
                    "sensors": sensors,
                }
            )

        true_final_rul = int(round(float(unit_df.iloc[-1]["RUL"])))
        profiles.append(
            {
                "machine_id": str(spec["machine_id"]),
                "display_name": str(spec["display_name"]),
                "source_type": "nasa_rul",
                "profile_type": str(spec["profile_type"]),
                "test_unit_id": uid,
                "true_final_rul": true_final_rul,
                "total_cycles": int(len(records)),
                "records": records,
            }
        )

    payload = {
        "source": "test_FD001.txt",
        "rul_cap": int(NASA_RUL_CAP),
        "active_op_cols": list(active_op_cols),
        "active_sensor_cols": list(active_sensor_cols),
        "profiles": profiles,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def _update_metrics_report(report_path: Path, nasa_report: dict[str, Any]) -> None:
    report_path.parent.mkdir(parents=True, exist_ok=True)
    if report_path.is_file():
        existing = json.loads(report_path.read_text(encoding="utf-8"))
        if not isinstance(existing, dict):
            existing = {}
    else:
        existing = {}

    existing["nasa_rul"] = nasa_report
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

    print("=== [Motor A] NASA C-MAPSS FD001 RUL Training Pipeline ===")

    # 1. Load raw data & compute clipped RUL
    train_raw, test_raw, rul_test = load_nasa_fd001(raw_dir)
    train_raw = compute_nasa_train_rul(train_raw, cap=NASA_RUL_CAP)
    test_with_rul = compute_nasa_test_rul(test_raw, rul_test, cap=NASA_RUL_CAP)

    # 2. Strict unit_id-based 80/20 split
    train_df, val_df, train_units, val_units = split_nasa_by_unit(
        train_raw,
        val_size=0.20,
        random_state=RANDOM_SEED,
    )
    if len(train_units) != 80 or len(val_units) != 20:
        raise RuntimeError(
            f"Unexpected split unit counts: train={len(train_units)}, val={len(val_units)}"
        )
    if not set(train_units).isdisjoint(set(val_units)):
        raise RuntimeError("Leakage detected: train_units and val_units overlap.")

    # 3. Train-only constant column detection
    const_cols = detect_constant_columns(train_df)
    active_op_cols = [c for c in NASA_RAW_OP_COLS if c not in const_cols]
    active_sensor_cols = [c for c in NASA_RAW_SENSOR_COLS if c not in const_cols]
    feature_columns = get_nasa_feature_columns(active_op_cols, active_sensor_cols)
    print(
        f"Split: {len(train_units)} train units ({len(train_df)} rows), "
        f"{len(val_units)} val units ({len(val_df)} rows)."
    )
    print(f"Dropped constant cols ({len(const_cols)}): {const_cols}")
    print(f"Total engineered features: {len(feature_columns)}")

    # 4. Separate rolling feature computation per split
    train_feat = add_nasa_rolling_features(
        train_df,
        active_sensor_cols=active_sensor_cols,
    )
    val_feat = add_nasa_rolling_features(
        val_df,
        active_sensor_cols=active_sensor_cols,
    )
    test_feat = add_nasa_rolling_features(
        test_with_rul,
        active_sensor_cols=active_sensor_cols,
    )

    # 5. Train-only StandardScaler fit_transform
    scaler = StandardScaler()
    x_train = scaler.fit_transform(
        train_feat[feature_columns].to_numpy(dtype=np.float64)
    )
    x_val = scaler.transform(val_feat[feature_columns].to_numpy(dtype=np.float64))
    x_test_all = scaler.transform(test_feat[feature_columns].to_numpy(dtype=np.float64))

    y_train = train_feat["RUL"].to_numpy(dtype=np.float64)
    y_val = val_feat["RUL"].to_numpy(dtype=np.float64)

    # Official unseen test evaluation slice: last observed cycle per test unit (100 rows)
    last_cycle_idx = test_feat.groupby("unit_id", sort=True)["cycle"].idxmax().to_numpy()
    x_test_last = x_test_all[last_cycle_idx]
    y_test_last = np.minimum(rul_test, NASA_RUL_CAP).astype(np.float64)
    if not np.allclose(test_feat.loc[last_cycle_idx, "RUL"].to_numpy(dtype=np.float64), y_test_last):
        raise RuntimeError("Mismatch between test_feat last-cycle RUL and RUL_FD001.txt.")

    # 6. Train 3 tree-based models on consistent float64 ndarrays
    tree_specs: list[tuple[str, str, Any]] = [
        (
            "random_forest",
            "Random Forest",
            RandomForestRegressor(
                n_estimators=200,
                max_depth=16,
                min_samples_leaf=3,
                max_features="sqrt",
                n_jobs=-1,
                random_state=RANDOM_SEED,
            ),
        ),
        (
            "xgboost",
            "XGBoost",
            XGBRegressor(
                n_estimators=400,
                learning_rate=0.05,
                max_depth=6,
                subsample=0.8,
                colsample_bytree=0.8,
                reg_lambda=1.0,
                tree_method="hist",
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        ),
        (
            "lightgbm",
            "LightGBM",
            LGBMRegressor(
                n_estimators=400,
                learning_rate=0.05,
                num_leaves=31,
                subsample=0.8,
                colsample_bytree=0.8,
                reg_lambda=1.0,
                random_state=RANDOM_SEED,
                n_jobs=-1,
                verbose=-1,
            ),
        ),
    ]

    trained_tree_models: dict[str, Any] = {}
    models_report: dict[str, dict[str, Any]] = {}

    for key, display_name, estimator in tree_specs:
        print(f"Training {display_name}...")
        t0 = time.perf_counter()
        estimator.fit(x_train, y_train)
        train_time = float(time.perf_counter() - t0)

        val_pred = np.clip(estimator.predict(x_val), 0.0, float(NASA_RUL_CAP))
        test_pred = np.clip(estimator.predict(x_test_last), 0.0, float(NASA_RUL_CAP))

        val_metrics = evaluate_rul_predictions(y_val, val_pred)
        test_metrics = evaluate_rul_predictions(y_test_last, test_pred)

        trained_tree_models[key] = estimator
        models_report[key] = {
            "display_name": display_name,
            "model_family": "tree",
            "val_metrics": val_metrics,
            "test_metrics": test_metrics,
            "train_time_sec": round(train_time, 4),
        }
        print(
            f"  {display_name}: val_rmse={val_metrics['rmse']:.4f}, "
            f"val_r2={val_metrics['r2']:.4f}, test_rmse={test_metrics['rmse']:.4f}, "
            f"time={train_time:.2f}s"
        )

    # 7. Train PyTorch LSTM (CUDA automatic, CPU fallback)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    device_str = (
        f"cuda ({torch.cuda.get_device_name(0)})" if device.type == "cuda" else "cpu"
    )
    print(f"Training PyTorch LSTM on {device_str}...")

    x_train_seq, y_train_seq = build_nasa_sequences(
        train_feat,
        feature_columns=feature_columns,
        scaled_matrix=x_train,
        seq_len=SEQ_LEN,
        target_col="RUL",
        last_only=False,
    )
    x_val_seq, y_val_seq = build_nasa_sequences(
        val_feat,
        feature_columns=feature_columns,
        scaled_matrix=x_val,
        seq_len=SEQ_LEN,
        target_col="RUL",
        last_only=False,
    )
    x_test_seq, y_test_seq = build_nasa_sequences(
        test_feat,
        feature_columns=feature_columns,
        scaled_matrix=x_test_all,
        seq_len=SEQ_LEN,
        target_col="RUL",
        last_only=True,
    )
    if x_test_seq.shape != (100, SEQ_LEN, len(feature_columns)):
        raise RuntimeError(f"Unexpected LSTM test sequence shape: {x_test_seq.shape}")
    if y_train_seq is None or y_val_seq is None or y_test_seq is None:
        raise RuntimeError("LSTM targets must not be None.")

    lstm_model, lstm_time, lstm_best_epoch = _train_pytorch_lstm(
        x_train_seq=x_train_seq,
        y_train_seq=y_train_seq,
        x_val_seq=x_val_seq,
        y_val_seq=y_val_seq,
        device=device,
    )
    lstm_val_pred = predict_nasa_lstm(
        lstm_model,
        x_val_seq,
        device=device,
        batch_size=256,
        rul_cap=float(NASA_RUL_CAP),
    )
    lstm_test_pred = predict_nasa_lstm(
        lstm_model,
        x_test_seq,
        device=device,
        batch_size=256,
        rul_cap=float(NASA_RUL_CAP),
    )
    lstm_model.to("cpu")
    if device.type == "cuda":
        torch.cuda.synchronize()
        torch.cuda.empty_cache()
    lstm_val_metrics = evaluate_rul_predictions(y_val_seq, lstm_val_pred)
    lstm_test_metrics = evaluate_rul_predictions(y_test_seq, lstm_test_pred)

    models_report["lstm"] = {
        "display_name": "PyTorch LSTM",
        "model_family": "deep_learning",
        "val_metrics": lstm_val_metrics,
        "test_metrics": lstm_test_metrics,
        "train_time_sec": round(lstm_time, 4),
    }
    print(
        f"  PyTorch LSTM (best_epoch={lstm_best_epoch}): "
        f"val_rmse={lstm_val_metrics['rmse']:.4f}, val_r2={lstm_val_metrics['r2']:.4f}, "
        f"test_rmse={lstm_test_metrics['rmse']:.4f}, time={lstm_time:.2f}s"
    )

    # 8. Strict validation-only model selection (never select on test!)
    def _selection_key(name: str) -> tuple[float, float]:
        vm = models_report[name]["val_metrics"]
        return (float(vm["rmse"]), float(vm["nasa_score"]))

    best_model_name = min(models_report.keys(), key=_selection_key)
    best_tree_model_name = min(trained_tree_models.keys(), key=_selection_key)
    best_tree_model = trained_tree_models[best_tree_model_name]

    print(
        f"Selected best_model={best_model_name} (val_rmse={models_report[best_model_name]['val_metrics']['rmse']:.4f}), "
        f"best_tree_model={best_tree_model_name} (val_rmse={models_report[best_tree_model_name]['val_metrics']['rmse']:.4f})"
    )

    # 9. Persist scaler, tree model, TreeExplainer, LSTM checkpoint, and best overall model
    scaler_path = models_dir / "nasa_scaler.joblib"
    best_tree_path = models_dir / "nasa_best_tree_model.joblib"
    explainer_path = models_dir / "nasa_tree_explainer.joblib"
    lstm_path = models_dir / "nasa_lstm_model.pt"
    metadata_path = models_dir / "nasa_metadata.json"

    joblib.dump(scaler, scaler_path)
    joblib.dump(best_tree_model, best_tree_path)

    print(f"Building shap.TreeExplainer for {best_tree_model_name}...")
    tree_explainer = shap.TreeExplainer(best_tree_model)
    joblib.dump(tree_explainer, explainer_path)

    lstm_extra_meta = {
        "best_epoch": int(lstm_best_epoch),
        "val_rmse": float(lstm_val_metrics["rmse"]),
        "test_rmse": float(lstm_test_metrics["rmse"]),
        "trained_device": device_str,
    }
    save_nasa_lstm_checkpoint(
        model=lstm_model,
        path=lstm_path,
        input_dim=len(feature_columns),
        hidden_dim=LSTM_HIDDEN_DIM,
        num_layers=LSTM_NUM_LAYERS,
        dropout=LSTM_DROPOUT,
        seq_len=SEQ_LEN,
        extra_meta=lstm_extra_meta,
    )

    # Save copy of overall best model and clean opposite stale extension if any
    best_joblib_path = models_dir / "nasa_best_model.joblib"
    best_pt_path = models_dir / "nasa_best_model.pt"
    if best_model_name == "lstm":
        best_model_type = "lstm"
        best_model_rel = "ml/models/nasa_best_model.pt"
        if best_joblib_path.exists():
            best_joblib_path.unlink()
        save_nasa_lstm_checkpoint(
            model=lstm_model,
            path=best_pt_path,
            input_dim=len(feature_columns),
            hidden_dim=LSTM_HIDDEN_DIM,
            num_layers=LSTM_NUM_LAYERS,
            dropout=LSTM_DROPOUT,
            seq_len=SEQ_LEN,
            extra_meta=lstm_extra_meta,
        )
    else:
        best_model_type = "tree"
        best_model_rel = "ml/models/nasa_best_model.joblib"
        if best_pt_path.exists():
            best_pt_path.unlink()
        joblib.dump(trained_tree_models[best_model_name], best_joblib_path)

    metadata = {
        "best_model_name": best_model_name,
        "best_model_type": best_model_type,
        "best_model_path": best_model_rel,
        "best_tree_model_name": best_tree_model_name,
        "best_tree_model_path": "ml/models/nasa_best_tree_model.joblib",
        "explainer_path": "ml/models/nasa_tree_explainer.joblib",
        "scaler_path": "ml/models/nasa_scaler.joblib",
        "lstm_model_path": "ml/models/nasa_lstm_model.pt",
        "active_op_cols": active_op_cols,
        "active_sensor_cols": active_sensor_cols,
        "dropped_constant_cols": const_cols,
        "feature_columns": feature_columns,
        "rul_cap": int(NASA_RUL_CAP),
        "seq_len": int(SEQ_LEN),
        "train_units": [int(u) for u in train_units],
        "val_units": [int(u) for u in val_units],
        "torch_device": device_str,
    }
    metadata_path.write_text(
        json.dumps(metadata, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    # 10. Write/merge ml/reports/metrics.json
    feature_importance = _build_feature_importance_top20(best_tree_model, feature_columns)
    nasa_report = {
        "best_model": best_model_name,
        "best_tree_model": best_tree_model_name,
        "selection_metric": "val_rmse",
        "rul_cap": int(NASA_RUL_CAP),
        "seq_len": int(SEQ_LEN),
        "n_features": int(len(feature_columns)),
        "train_units_count": int(len(train_units)),
        "val_units_count": int(len(val_units)),
        "test_units_count": int(len(y_test_last)),
        "torch_device": device_str,
        "models": models_report,
        "feature_importance": feature_importance,
    }
    _update_metrics_report(reports_dir / "metrics.json", nasa_report)

    # 11. Export 3 unseen test simulator profiles
    _export_nasa_sim_profiles(
        test_with_rul=test_with_rul,
        active_op_cols=active_op_cols,
        active_sensor_cols=active_sensor_cols,
        output_path=processed_dir / "nasa_sim_profiles.json",
    )

    print("=== [Motor A] Training & artifact export completed successfully! ===")


if __name__ == "__main__":
    main()
