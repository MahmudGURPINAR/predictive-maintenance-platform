"""Evaluation metrics, cost-sensitive threshold optimization, and SHAP utilities.

All dictionary/list outputs use native Python primitives (float, int, str, list,
dict, None) so they serialize directly via json.dumps and FastAPI responses.
"""

from __future__ import annotations

from typing import Any, Sequence

import numpy as np
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_recall_fscore_support,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
)

DEFAULT_AI4I_CLASS_NAMES: list[str] = ["Normal", "TWF", "HDF", "PWF", "OSF"]


def _as_1d_float_array(values: Any, name: str) -> np.ndarray:
    arr = np.asarray(values, dtype=np.float64).reshape(-1)
    if arr.size == 0:
        raise ValueError(f"{name} cannot be empty.")
    if not np.all(np.isfinite(arr)):
        raise ValueError(f"{name} contains non-finite values.")
    return arr


def _as_1d_int_array(values: Any, name: str) -> np.ndarray:
    arr_f = _as_1d_float_array(values, name)
    arr_i = arr_f.astype(np.int64)
    if not np.all(arr_f == arr_i):
        raise ValueError(f"{name} must contain integer class labels.")
    return arr_i


# =============================================================================
# NASA RUL Regression Metrics
# =============================================================================


def compute_rmse(y_true: Any, y_pred: Any) -> float:
    """Compute Root Mean Squared Error."""
    yt = _as_1d_float_array(y_true, "y_true")
    yp = _as_1d_float_array(y_pred, "y_pred")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_pred {yp.shape}.")
    return float(np.sqrt(mean_squared_error(yt, yp)))


def compute_r2(y_true: Any, y_pred: Any) -> float:
    """Compute coefficient of determination (R^2)."""
    yt = _as_1d_float_array(y_true, "y_true")
    yp = _as_1d_float_array(y_pred, "y_pred")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_pred {yp.shape}.")
    return float(r2_score(yt, yp))


def nasa_asymmetric_score(y_true: Any, y_pred: Any) -> float:
    """Compute NASA C-MAPSS asymmetric scoring penalty (overflow-protected).

    d = y_pred - y_true:
      - d < 0 (early prediction):  exp(-d / 13.0) - 1.0
      - d >= 0 (late prediction):  exp(d / 10.0) - 1.0
    Late predictions are penalized more heavily than early predictions.
    """
    yt = _as_1d_float_array(y_true, "y_true")
    yp = _as_1d_float_array(y_pred, "y_pred")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_pred {yp.shape}.")

    d = yp - yt
    exponent = np.where(d < 0.0, -d / 13.0, d / 10.0)
    exponent = np.clip(exponent, -50.0, 50.0)
    score = np.sum(np.exp(exponent) - 1.0)
    return float(score)


def evaluate_rul_predictions(y_true: Any, y_pred: Any) -> dict[str, float | int]:
    """Return full JSON-serializable RUL regression metric bundle."""
    yt = _as_1d_float_array(y_true, "y_true")
    yp = _as_1d_float_array(y_pred, "y_pred")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_pred {yp.shape}.")

    return {
        "rmse": float(np.sqrt(mean_squared_error(yt, yp))),
        "r2": float(r2_score(yt, yp)),
        "nasa_score": nasa_asymmetric_score(yt, yp),
        "mae": float(mean_absolute_error(yt, yp)),
        "n_samples": int(yt.size),
    }


# =============================================================================
# AI4I Classification Metrics
# =============================================================================


def evaluate_binary_classification(
    y_true: Any,
    y_proba: Any,
    threshold: float = 0.50,
) -> dict[str, Any]:
    """Evaluate binary fault probabilities at a given decision threshold."""
    if not (0.0 <= threshold <= 1.0):
        raise ValueError(f"threshold must be in [0, 1], got {threshold}.")

    yt = _as_1d_int_array(y_true, "y_true")
    yp = _as_1d_float_array(y_proba, "y_proba")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_proba {yp.shape}.")

    y_pred = (yp >= float(threshold)).astype(np.int64)
    cm = confusion_matrix(yt, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))

    unique_classes = np.unique(yt)
    if unique_classes.size == 2:
        roc_auc = float(roc_auc_score(yt, yp))
        pr_auc = float(average_precision_score(yt, yp))
    else:
        roc_auc = 0.0
        pr_auc = 0.0

    return {
        "threshold": float(threshold),
        "f1": float(f1_score(yt, y_pred, zero_division=0)),
        "recall": float(recall_score(yt, y_pred, zero_division=0)),
        "precision": float(precision_score(yt, y_pred, zero_division=0)),
        "roc_auc": roc_auc,
        "pr_auc": pr_auc,
        "confusion_matrix": [[tn, fp], [fn, tp]],
        "tn": tn,
        "fp": fp,
        "fn": fn,
        "tp": tp,
    }


def evaluate_multiclass_classification(
    y_true: Any,
    y_pred: Any,
    class_names: list[str] | None = None,
) -> dict[str, Any]:
    """Evaluate 5-class (or arbitrary K-class) fault diagnosis predictions."""
    names = list(class_names) if class_names is not None else list(DEFAULT_AI4I_CLASS_NAMES)
    if not names:
        raise ValueError("class_names cannot be empty.")

    yt = _as_1d_int_array(y_true, "y_true")
    yp = _as_1d_int_array(y_pred, "y_pred")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_pred {yp.shape}.")

    labels = list(range(len(names)))
    cm = confusion_matrix(yt, yp, labels=labels)
    cm_list = [[int(cell) for cell in row] for row in cm]

    prec, rec, f1_arr, sup = precision_recall_fscore_support(
        yt,
        yp,
        labels=labels,
        average=None,
        zero_division=0,
    )
    per_class: dict[str, dict[str, float | int]] = {}
    for idx, name in enumerate(names):
        per_class[str(name)] = {
            "precision": float(prec[idx]),
            "recall": float(rec[idx]),
            "f1": float(f1_arr[idx]),
            "support": int(sup[idx]),
        }

    return {
        "macro_f1": float(f1_score(yt, yp, labels=labels, average="macro", zero_division=0)),
        "weighted_f1": float(
            f1_score(yt, yp, labels=labels, average="weighted", zero_division=0)
        ),
        "macro_recall": float(
            recall_score(yt, yp, labels=labels, average="macro", zero_division=0)
        ),
        "accuracy": float(accuracy_score(yt, yp)),
        "class_names": [str(n) for n in names],
        "confusion_matrix": cm_list,
        "per_class": per_class,
    }


# =============================================================================
# Cost-Sensitive Threshold Optimization
# =============================================================================


def _evaluate_cost_point(
    yt: np.ndarray,
    yp: np.ndarray,
    threshold: float,
    fn_cost: float,
    fp_cost: float,
) -> dict[str, float | int]:
    pred_pos = yp >= threshold
    actual_pos = yt == 1
    actual_neg = yt == 0

    tp = int(np.sum(actual_pos & pred_pos))
    fn = int(np.sum(actual_pos & (~pred_pos)))
    fp = int(np.sum(actual_neg & pred_pos))
    tn = int(np.sum(actual_neg & (~pred_pos)))

    total_cost = float(fn * fn_cost + fp * fp_cost)
    recall = float(tp / (tp + fn)) if (tp + fn) > 0 else 0.0
    precision = float(tp / (tp + fp)) if (tp + fp) > 0 else 0.0
    f1 = (
        float(2.0 * precision * recall / (precision + recall))
        if (precision + recall) > 0.0
        else 0.0
    )

    return {
        "threshold": float(threshold),
        "total_cost": total_cost,
        "fn": fn,
        "fp": fp,
        "tp": tp,
        "tn": tn,
        "recall": recall,
        "precision": precision,
        "f1": f1,
    }


def compute_cost_curve(
    y_true: Any,
    y_proba: Any,
    fn_cost: float = 50000.0,
    fp_cost: float = 1500.0,
    t_min: float = 0.05,
    t_max: float = 0.95,
    step: float = 0.01,
) -> dict[str, Any]:
    """Scan probability thresholds to minimize total FN/FP maintenance cost.

    Shared by both offline Stage 1 optimization and Stage 2 POST /api/v1/cost-simulation.
    """
    if fn_cost < 0.0 or fp_cost < 0.0:
        raise ValueError(
            f"fn_cost and fp_cost must be non-negative, got fn_cost={fn_cost}, fp_cost={fp_cost}."
        )
    if not (0.0 < t_min < t_max < 1.0):
        raise ValueError(f"Invalid threshold range: t_min={t_min}, t_max={t_max}.")
    if step <= 0.0:
        raise ValueError(f"step must be positive, got {step}.")

    yt = _as_1d_int_array(y_true, "y_true")
    yp = _as_1d_float_array(y_proba, "y_proba")
    if yt.shape != yp.shape:
        raise ValueError(f"Shape mismatch: y_true {yt.shape} vs y_proba {yp.shape}.")

    n_steps = int(round((t_max - t_min) / step))
    thresholds = [round(t_min + i * step, 6) for i in range(n_steps + 1)]
    thresholds = [t for t in thresholds if t <= t_max + 1e-9]

    curve = [
        _evaluate_cost_point(yt, yp, t, float(fn_cost), float(fp_cost))
        for t in thresholds
    ]
    best = min(curve, key=lambda p: (p["total_cost"], -p["f1"], -p["recall"]))

    baseline_threshold = 0.50
    baseline_point = next(
        (p for p in curve if abs(float(p["threshold"]) - baseline_threshold) <= 1e-9),
        None,
    )
    if baseline_point is None:
        baseline_point = _evaluate_cost_point(
            yt, yp, baseline_threshold, float(fn_cost), float(fp_cost)
        )

    baseline_cost = float(baseline_point["total_cost"])
    optimal_cost = float(best["total_cost"])
    savings_amount = float(baseline_cost - optimal_cost)
    savings_pct = (
        float((savings_amount / baseline_cost) * 100.0) if baseline_cost > 0.0 else 0.0
    )

    return {
        "fn_cost": float(fn_cost),
        "fp_cost": float(fp_cost),
        "optimal_threshold": float(best["threshold"]),
        "optimal_cost": optimal_cost,
        "baseline_threshold": baseline_threshold,
        "baseline_cost": baseline_cost,
        "savings_amount": savings_amount,
        "savings_pct": savings_pct,
        "curve": curve,
    }


# =============================================================================
# SHAP Normalization & Top-K Contributor Extraction
# =============================================================================


def normalize_shap_values(raw_shap: Any, class_index: int = 1) -> np.ndarray:
    """Normalize any SHAP output format into a finite 2D float64 array (N, F).

    Supports:
      - shap.Explanation objects (1D, 2D, 3D)
      - list / tuple of ndarrays (e.g. legacy LightGBM/RF binary or multiclass)
      - 3D ndarray (N, F, C) -> slices [:, :, class_index]
      - 2D ndarray (N, F)
      - 1D ndarray (F,) -> reshaped to (1, F)
    """
    payload = raw_shap
    if hasattr(payload, "values") and not isinstance(payload, (dict, np.ndarray, list, tuple)):
        payload = payload.values

    if isinstance(payload, (list, tuple)):
        if len(payload) == 0:
            raise ValueError("raw_shap list/tuple cannot be empty.")
        if class_index < 0 or class_index >= len(payload):
            raise IndexError(
                f"class_index={class_index} out of bounds for SHAP list of length {len(payload)}."
            )
        arr = np.asarray(payload[class_index], dtype=np.float64)
    else:
        arr = np.asarray(payload, dtype=np.float64)

    if arr.ndim == 1:
        arr = arr.reshape(1, -1)
    elif arr.ndim == 2:
        pass
    elif arr.ndim == 3:
        if class_index < 0 or class_index >= arr.shape[2]:
            raise IndexError(
                f"class_index={class_index} out of bounds for 3D SHAP array with C={arr.shape[2]}."
            )
        arr = arr[:, :, class_index]
    else:
        raise ValueError(f"Unsupported SHAP array ndim={arr.ndim}, shape={arr.shape}.")

    if arr.size == 0:
        raise ValueError("Normalized SHAP array is empty.")
    if not np.all(np.isfinite(arr)):
        raise ValueError("SHAP values contain non-finite entries.")

    return np.ascontiguousarray(arr, dtype=np.float64)


def _resolve_feature_values(
    feature_values: Any,
    feature_names: Sequence[str],
) -> list[float | None]:
    n_feats = len(feature_names)
    if feature_values is None:
        return [None] * n_feats

    if isinstance(feature_values, dict):
        resolved: list[float | None] = []
        for name in feature_names:
            val = feature_values.get(name)
            if val is None:
                resolved.append(None)
            else:
                fval = float(val)
                resolved.append(fval if np.isfinite(fval) else None)
        return resolved

    # Handle pandas DataFrame/Series or numpy/list sequence
    if hasattr(feature_values, "to_numpy"):
        arr = np.asarray(feature_values.to_numpy(), dtype=np.float64)
    else:
        arr = np.asarray(feature_values, dtype=np.float64)

    if arr.ndim == 2 and arr.shape[0] == 1:
        arr = arr[0]
    if arr.ndim != 1 or arr.shape[0] != n_feats:
        raise ValueError(
            f"feature_values shape {arr.shape} does not match {n_feats} features."
        )
    return [float(v) if np.isfinite(v) else None for v in arr]


def extract_top_shap_contributors(
    shap_values_1d: Any,
    feature_names: list[str],
    feature_values: Any = None,
    top_k: int = 5,
    label_map: dict[str, str] | None = None,
    higher_value_is_risk: bool = True,
) -> list[dict[str, Any]]:
    """Extract top-K SHAP contributors ranked by |shap_value| with physical risk direction.

    - higher_value_is_risk=True  (AI4I fault probability): shap_value > 0 => 'risk_increase'
    - higher_value_is_risk=False (NASA RUL remaining life): shap_value < 0 => 'risk_increase'
    """
    if top_k < 1:
        raise ValueError(f"top_k must be >= 1, got {top_k}.")
    if not feature_names:
        raise ValueError("feature_names cannot be empty.")

    sv = np.asarray(shap_values_1d, dtype=np.float64)
    if sv.ndim == 2 and sv.shape[0] == 1:
        sv = sv[0]
    if sv.ndim != 1:
        raise ValueError(f"shap_values_1d must be 1D (or 1xF), got shape {sv.shape}.")
    if sv.shape[0] != len(feature_names):
        raise ValueError(
            f"shap_values_1d length ({sv.shape[0]}) != len(feature_names) ({len(feature_names)})."
        )
    if not np.all(np.isfinite(sv)):
        raise ValueError("shap_values_1d contains non-finite values.")

    fvals = _resolve_feature_values(feature_values, feature_names)
    ranked_indices = sorted(
        range(len(feature_names)),
        key=lambda idx: (-abs(float(sv[idx])), idx),
    )[:top_k]

    contributors: list[dict[str, Any]] = []
    for idx in ranked_indices:
        feat = str(feature_names[idx])
        sval = float(sv[idx])
        label = str(label_map[feat]) if (label_map is not None and feat in label_map) else feat
        if higher_value_is_risk:
            direction = "risk_increase" if sval > 0.0 else "risk_decrease"
        else:
            direction = "risk_increase" if sval < 0.0 else "risk_decrease"

        contributors.append(
            {
                "feature": feat,
                "label": label,
                "shap_value": sval,
                "abs_shap": abs(sval),
                "feature_value": fvals[idx],
                "direction": direction,
            }
        )
    return contributors
