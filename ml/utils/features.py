"""Leakage-free data loading and feature engineering utilities.

Single source of truth for both Stage 1 offline model training and Stage 2
real-time inference (NASA C-MAPSS FD001 RUL + AI4I 2020 fault diagnosis).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view
from sklearn.model_selection import train_test_split

# =============================================================================
# NASA C-MAPSS FD001 Constants
# =============================================================================

NASA_RAW_OP_COLS: list[str] = ["op1", "op2", "op3"]
NASA_RAW_SENSOR_COLS: list[str] = [f"s{i}" for i in range(1, 22)]
NASA_COLUMNS: list[str] = ["unit_id", "cycle"] + NASA_RAW_OP_COLS + NASA_RAW_SENSOR_COLS
NASA_RUL_CAP: int = 125
NASA_ROLLING_WINDOWS: tuple[int, int] = (5, 20)

NASA_SENSOR_LABELS: dict[str, str] = {
    "op1": "Çalışma Ayarı 1 (İrtifa)",
    "op2": "Çalışma Ayarı 2 (Mach Sayısı)",
    "op3": "Çalışma Ayarı 3 (Gaz Kolu Açısı)",
    "s1": "Fan Giriş Sıcaklığı (T2)",
    "s2": "Alçak Basınç Kompresörü Çıkış Sıcaklığı (T24)",
    "s3": "Yüksek Basınç Kompresörü Çıkış Sıcaklığı (T30)",
    "s4": "Alçak Basınç Türbini Çıkış Sıcaklığı (T50)",
    "s5": "Fan Giriş Basıncı (P2)",
    "s6": "Bypass Kanalı Toplam Basıncı (P15)",
    "s7": "Yüksek Basınç Kompresörü Çıkış Basıncı (P30)",
    "s8": "Fiziksel Fan Hızı (Nf)",
    "s9": "Fiziksel Çekirdek Hızı (Nc)",
    "s10": "Motor Basınç Oranı (epr)",
    "s11": "Yüksek Basınç Kompresörü Statik Basıncı (Ps30)",
    "s12": "Yakıt Akışı / Statik Basınç Oranı (phi)",
    "s13": "Düzeltilmiş Fan Hızı (NRf)",
    "s14": "Düzeltilmiş Çekirdek Hızı (NRc)",
    "s15": "Bypass Oranı (BPR)",
    "s16": "Yanma Odası Yakıt-Hava Oranı (farB)",
    "s17": "Hava Çekiş Entalpisi (htBleed)",
    "s18": "İstenen Fan Hızı (Nf_dmd)",
    "s19": "İstenen Düzeltilmiş Fan Hızı (PCNfR_dmd)",
    "s20": "Yüksek Basınç Türbini Soğutma Havası (W31)",
    "s21": "Alçak Basınç Türbini Soğutma Havası (W32)",
}

# =============================================================================
# AI4I 2020 Constants
# =============================================================================

AI4I_RAW_TO_CANONICAL: dict[str, str] = {
    "Air temperature [K]": "air_temp",
    "Process temperature [K]": "process_temp",
    "Rotational speed [rpm]": "rpm",
    "Torque [Nm]": "torque",
    "Tool wear [min]": "tool_wear",
}

AI4I_TYPE_MAPPING: dict[str, int] = {"L": 0, "M": 1, "H": 2}

AI4I_FEATURE_COLS: list[str] = [
    "type_code",
    "air_temp",
    "process_temp",
    "rpm",
    "torque",
    "tool_wear",
    "temp_diff",
    "mech_power",
    "wear_torque",
]

AI4I_CLASS_NAMES: list[str] = ["Normal", "TWF", "HDF", "PWF", "OSF"]
AI4I_CLASS_TO_IDX: dict[str, int] = {
    "Normal": 0,
    "TWF": 1,
    "HDF": 2,
    "PWF": 3,
    "OSF": 4,
}
AI4I_MULTICLASS_PRIORITY: tuple[str, ...] = ("TWF", "PWF", "OSF", "HDF")

AI4I_FEATURE_LABELS: dict[str, str] = {
    "type_code": "Ürün Kalite Tipi (L/M/H)",
    "air_temp": "Ortam Hava Sıcaklığı [K]",
    "process_temp": "Proses Sıcaklığı [K]",
    "rpm": "Dönüş Hızı [rpm]",
    "torque": "Tork [Nm]",
    "tool_wear": "Takım Aşınması [dk]",
    "temp_diff": "Sıcaklık Farkı (Proses - Hava) [K]",
    "mech_power": "Mekanik Güç İndeksi (Tork × RPM)",
    "wear_torque": "Aşınma-Tork Yükü (Aşınma × Tork)",
}

_AI4I_EXPECTED_RAW_COLS: list[str] = [
    "UDI",
    "Product ID",
    "Type",
    "Air temperature [K]",
    "Process temperature [K]",
    "Rotational speed [rpm]",
    "Torque [Nm]",
    "Tool wear [min]",
    "Machine failure",
    "TWF",
    "HDF",
    "PWF",
    "OSF",
    "RNF",
]


# =============================================================================
# NASA C-MAPSS FD001 Functions
# =============================================================================


def _read_nasa_table(path: Path) -> pd.DataFrame:
    if not path.is_file():
        raise FileNotFoundError(f"NASA dataset file not found: {path}")

    df = pd.read_csv(path, sep=r"\s+", header=None)
    # Guard against trailing-whitespace empty columns if present
    df = df.dropna(axis=1, how="all")
    if df.shape[1] != len(NASA_COLUMNS):
        raise ValueError(
            f"Expected {len(NASA_COLUMNS)} columns in {path.name}, got {df.shape[1]}."
        )

    df.columns = NASA_COLUMNS
    df["unit_id"] = df["unit_id"].astype(np.int64)
    df["cycle"] = df["cycle"].astype(np.int64)
    float_cols = NASA_RAW_OP_COLS + NASA_RAW_SENSOR_COLS
    df[float_cols] = df[float_cols].astype(np.float64)

    values = df[float_cols].to_numpy()
    if not np.all(np.isfinite(values)):
        raise ValueError(f"Non-finite values detected in {path.name}.")

    return df


def load_nasa_fd001(
    raw_dir: str | Path = "data/raw",
) -> tuple[pd.DataFrame, pd.DataFrame, np.ndarray]:
    """Load NASA C-MAPSS FD001 train, test, and RUL files with strict validation."""
    base = Path(raw_dir)
    train_df = _read_nasa_table(base / "train_FD001.txt")
    test_df = _read_nasa_table(base / "test_FD001.txt")

    rul_path = base / "RUL_FD001.txt"
    if not rul_path.is_file():
        raise FileNotFoundError(f"NASA RUL file not found: {rul_path}")

    rul_test = np.loadtxt(rul_path, dtype=np.int64).reshape(-1)
    n_test_units = int(test_df["unit_id"].nunique())
    if len(rul_test) != n_test_units:
        raise ValueError(
            f"RUL_FD001 length ({len(rul_test)}) does not match test unit count ({n_test_units})."
        )
    if np.any(rul_test < 0):
        raise ValueError("Negative RUL values detected in RUL_FD001.txt.")

    return train_df, test_df, rul_test


def compute_nasa_train_rul(
    df: pd.DataFrame,
    cap: int = NASA_RUL_CAP,
) -> pd.DataFrame:
    """Compute piecewise-linear clipped RUL = min(max_cycle - cycle, cap) per unit."""
    if cap <= 0:
        raise ValueError(f"RUL cap must be positive, got {cap}.")
    for col in ("unit_id", "cycle"):
        if col not in df.columns:
            raise ValueError(f"Missing required column: {col}")

    out = df.copy()
    max_cycle = out.groupby("unit_id")["cycle"].transform("max")
    out["RUL"] = (max_cycle - out["cycle"]).clip(lower=0, upper=cap).astype(np.float64)
    return out


def compute_nasa_test_rul(
    test_df: pd.DataFrame,
    rul_test: np.ndarray,
    cap: int = NASA_RUL_CAP,
) -> pd.DataFrame:
    """Compute clipped per-cycle RUL on test_FD001 using RUL_FD001 end-of-sequence labels."""
    if cap <= 0:
        raise ValueError(f"RUL cap must be positive, got {cap}.")
    for col in ("unit_id", "cycle"):
        if col not in test_df.columns:
            raise ValueError(f"Missing required column: {col}")

    out = test_df.copy()
    sorted_units = sorted(int(u) for u in out["unit_id"].unique())
    rul_arr = np.asarray(rul_test, dtype=np.int64).reshape(-1)
    if len(rul_arr) != len(sorted_units):
        raise ValueError(
            f"rul_test length ({len(rul_arr)}) must match unique test units ({len(sorted_units)})."
        )

    rul_map = dict(zip(sorted_units, rul_arr.tolist()))
    max_cycle = out.groupby("unit_id")["cycle"].transform("max")
    rul_at_last = out["unit_id"].map(rul_map)
    out["RUL"] = (
        (rul_at_last + (max_cycle - out["cycle"]))
        .clip(lower=0, upper=cap)
        .astype(np.float64)
    )
    return out


def split_nasa_by_unit(
    df: pd.DataFrame,
    val_size: float = 0.20,
    random_state: int = 42,
) -> tuple[pd.DataFrame, pd.DataFrame, list[int], list[int]]:
    """Split NASA dataset strictly by unique unit_id to prevent cross-unit leakage."""
    if not (0.0 < val_size < 1.0):
        raise ValueError(f"val_size must be in (0, 1), got {val_size}.")
    if "unit_id" not in df.columns:
        raise ValueError("Missing required column: unit_id")

    unique_units = sorted(int(u) for u in df["unit_id"].unique())
    if len(unique_units) < 2:
        raise ValueError("At least 2 unique units are required for splitting.")

    train_u, val_u = train_test_split(
        unique_units,
        test_size=val_size,
        random_state=random_state,
        shuffle=True,
    )
    train_units = sorted(int(u) for u in train_u)
    val_units = sorted(int(u) for u in val_u)
    if not set(train_units).isdisjoint(set(val_units)):
        raise RuntimeError("Train and validation unit_id sets overlap.")

    train_df = df[df["unit_id"].isin(train_units)].copy().reset_index(drop=True)
    val_df = df[df["unit_id"].isin(val_units)].copy().reset_index(drop=True)
    return train_df, val_df, train_units, val_units


def detect_constant_columns(
    train_df: pd.DataFrame,
    candidate_cols: list[str] | None = None,
    std_threshold: float = 1e-6,
) -> list[str]:
    """Identify zero/near-zero variance columns using training data only."""
    cols = (
        list(candidate_cols)
        if candidate_cols is not None
        else (NASA_RAW_OP_COLS + NASA_RAW_SENSOR_COLS)
    )
    missing = [c for c in cols if c not in train_df.columns]
    if missing:
        raise ValueError(f"Candidate columns missing from DataFrame: {missing}")

    stds = train_df[cols].std(ddof=0)
    return [c for c in cols if np.isnan(stds[c]) or float(stds[c]) <= std_threshold]


def get_nasa_feature_columns(
    active_op_cols: list[str],
    active_sensor_cols: list[str],
    windows: tuple[int, int] = NASA_ROLLING_WINDOWS,
) -> list[str]:
    """Return the deterministic NASA feature column ordering."""
    if len(windows) < 1:
        raise ValueError("windows must contain at least one window size.")
    long_window = windows[-1]
    cols: list[str] = list(active_op_cols) + list(active_sensor_cols)
    for sensor in active_sensor_cols:
        for w in windows:
            cols.append(f"{sensor}_roll_mean_{w}")
            cols.append(f"{sensor}_roll_std_{w}")
        cols.append(f"{sensor}_delta_1")
        cols.append(f"{sensor}_trend_{long_window}")
    return cols


def add_nasa_rolling_features(
    df: pd.DataFrame,
    active_sensor_cols: list[str],
    windows: tuple[int, int] = NASA_ROLLING_WINDOWS,
    group_col: str = "unit_id",
) -> pd.DataFrame:
    """Compute per-unit rolling mean/std, 1-step delta, and long-window trend.

    Uses single-shot pd.concat to avoid Pandas DataFrame fragmentation warnings
    and strictly isolates calculations inside each group_col boundary.
    """
    required = [group_col, "cycle"] + list(active_sensor_cols)
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"Missing required columns for rolling features: {missing}")
    if len(windows) < 1 or any(w < 1 for w in windows):
        raise ValueError(f"Invalid rolling windows: {windows}")

    out = df.sort_values([group_col, "cycle"], kind="mergesort").reset_index(drop=True)
    grouped = out.groupby(group_col, sort=False)

    roll_means: dict[int, pd.DataFrame] = {}
    roll_stds: dict[int, pd.DataFrame] = {}
    for w in windows:
        rm = (
            grouped[active_sensor_cols]
            .rolling(window=w, min_periods=1)
            .mean()
            .reset_index(level=0, drop=True)
            .reindex(out.index)
        )
        rs = (
            grouped[active_sensor_cols]
            .rolling(window=w, min_periods=1)
            .std(ddof=0)
            .reset_index(level=0, drop=True)
            .reindex(out.index)
            .fillna(0.0)
            .clip(lower=0.0)
        )
        roll_means[w] = rm
        roll_stds[w] = rs

    deltas = grouped[active_sensor_cols].diff(1).fillna(0.0)
    long_window = windows[-1]

    new_cols: dict[str, np.ndarray] = {}
    for sensor in active_sensor_cols:
        for w in windows:
            new_cols[f"{sensor}_roll_mean_{w}"] = roll_means[w][sensor].to_numpy(
                dtype=np.float64
            )
            new_cols[f"{sensor}_roll_std_{w}"] = roll_stds[w][sensor].to_numpy(
                dtype=np.float64
            )
        new_cols[f"{sensor}_delta_1"] = deltas[sensor].to_numpy(dtype=np.float64)
        new_cols[f"{sensor}_trend_{long_window}"] = (
            out[sensor].to_numpy(dtype=np.float64)
            - roll_means[long_window][sensor].to_numpy(dtype=np.float64)
        )

    derived_df = pd.DataFrame(new_cols, index=out.index, dtype=np.float64)
    if not np.all(np.isfinite(derived_df.to_numpy())):
        raise ValueError("Non-finite values generated in NASA rolling features.")

    return pd.concat([out, derived_df], axis=1)


def build_nasa_inference_features(
    history_records: list[dict[str, float]],
    active_op_cols: list[str],
    active_sensor_cols: list[str],
    feature_columns: list[str],
    windows: tuple[int, int] = NASA_ROLLING_WINDOWS,
) -> pd.DataFrame:
    """Build a single-row (1, F) NASA feature DataFrame from 1..N raw telemetry records.

    Reuses add_nasa_rolling_features to eliminate training-serving skew for both
    live sliding buffers (len <= 20) and single-point What-If requests (len == 1).
    """
    if not history_records:
        raise ValueError("history_records must contain at least one sensor record.")

    required_base = list(active_op_cols) + list(active_sensor_cols)
    rows: list[dict[str, float | int]] = []
    for idx, rec in enumerate(history_records, start=1):
        if not isinstance(rec, dict):
            raise ValueError(f"Record at index {idx - 1} must be a dict.")
        missing = [k for k in required_base if k not in rec or rec[k] is None]
        if missing:
            raise ValueError(
                f"Record at index {idx - 1} is missing required sensors/ops: {missing}"
            )
        row: dict[str, float | int] = {"unit_id": 0, "cycle": idx}
        for k in required_base:
            try:
                val = float(rec[k])
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"Non-numeric value for '{k}' at record {idx - 1}: {rec[k]!r}"
                ) from exc
            if not np.isfinite(val):
                raise ValueError(
                    f"Non-finite value for '{k}' at record {idx - 1}: {val}"
                )
            row[k] = val
        rows.append(row)

    temp_df = pd.DataFrame(rows)
    enriched = add_nasa_rolling_features(
        temp_df,
        active_sensor_cols=active_sensor_cols,
        windows=windows,
        group_col="unit_id",
    )

    missing_feats = [c for c in feature_columns if c not in enriched.columns]
    if missing_feats:
        raise ValueError(f"Requested feature_columns not available: {missing_feats}")

    last_row = enriched.iloc[[-1]][feature_columns].astype(np.float64).reset_index(drop=True)
    if not np.all(np.isfinite(last_row.to_numpy())):
        raise ValueError("Non-finite values produced in NASA inference features.")
    return last_row


def build_nasa_sequences(
    df: pd.DataFrame,
    feature_columns: list[str],
    scaled_matrix: np.ndarray,
    seq_len: int = 20,
    target_col: str | None = "RUL",
    last_only: bool = False,
) -> tuple[np.ndarray, np.ndarray | None]:
    """Build unit-isolated 3D sequence tensors (N_seq, seq_len, F) for PyTorch LSTM.

    Applies left-edge padding (repeating the unit's first cycle) when cycle < seq_len
    so sequences never cross unit_id boundaries or peek into the future.
    """
    if seq_len < 1:
        raise ValueError(f"seq_len must be >= 1, got {seq_len}.")
    for col in ("unit_id", "cycle"):
        if col not in df.columns:
            raise ValueError(f"Missing required column: {col}")

    matrix = np.asarray(scaled_matrix, dtype=np.float32)
    if matrix.ndim != 2:
        raise ValueError(f"scaled_matrix must be 2D, got shape {matrix.shape}.")
    if matrix.shape[0] != len(df):
        raise ValueError(
            f"scaled_matrix row count ({matrix.shape[0]}) != df length ({len(df)})."
        )
    if matrix.shape[1] != len(feature_columns):
        raise ValueError(
            f"scaled_matrix feature count ({matrix.shape[1]}) != len(feature_columns) ({len(feature_columns)})."
        )
    if not np.all(np.isfinite(matrix)):
        raise ValueError("Non-finite values detected in scaled_matrix.")

    y_source: np.ndarray | None = None
    if target_col is not None:
        if target_col not in df.columns:
            raise ValueError(f"Missing target_col '{target_col}' in DataFrame.")
        y_source = df[target_col].to_numpy(dtype=np.float32)
        if not np.all(np.isfinite(y_source)):
            raise ValueError(f"Non-finite values detected in target_col '{target_col}'.")

    unit_vals = df["unit_id"].to_numpy()
    cycle_vals = df["cycle"].to_numpy()
    unique_units = sorted(int(u) for u in np.unique(unit_vals))

    seq_blocks: list[np.ndarray] = []
    y_blocks: list[np.ndarray] = []

    for unit in unique_units:
        pos = np.flatnonzero(unit_vals == unit)
        # Sort positions within each unit by ascending cycle (stable)
        pos = pos[np.argsort(cycle_vals[pos], kind="mergesort")]
        unit_x = matrix[pos]
        t_len = unit_x.shape[0]

        if seq_len > 1:
            pad = np.repeat(unit_x[0:1], seq_len - 1, axis=0)
            padded = np.concatenate([pad, unit_x], axis=0)
        else:
            padded = unit_x

        if last_only:
            window = padded[t_len - 1 : t_len - 1 + seq_len]
            seq_blocks.append(window[np.newaxis, :, :])
            if y_source is not None:
                y_blocks.append(np.array([y_source[pos[-1]]], dtype=np.float32))
        else:
            # sliding_window_view over axis=0 yields (t_len, F, seq_len) -> transpose to (t_len, seq_len, F)
            windows = np.swapaxes(
                sliding_window_view(padded, window_shape=seq_len, axis=0), 1, 2
            )
            seq_blocks.append(np.ascontiguousarray(windows, dtype=np.float32))
            if y_source is not None:
                y_blocks.append(y_source[pos])

    x_seq = np.concatenate(seq_blocks, axis=0)
    y_seq = np.concatenate(y_blocks, axis=0) if y_source is not None else None
    return x_seq, y_seq


# =============================================================================
# AI4I 2020 Functions
# =============================================================================


def load_ai4i_dataset(raw_dir: str | Path = "data/raw") -> pd.DataFrame:
    """Load AI4I 2020 Predictive Maintenance dataset and validate schema."""
    path = Path(raw_dir) / "ai4i2020.csv"
    if not path.is_file():
        raise FileNotFoundError(f"AI4I dataset file not found: {path}")

    df = pd.read_csv(path)
    missing = [c for c in _AI4I_EXPECTED_RAW_COLS if c not in df.columns]
    if missing:
        raise ValueError(f"AI4I dataset missing expected columns: {missing}")
    return df.copy()


def _parse_ai4i_type_series(df: pd.DataFrame) -> np.ndarray:
    if "type_code" in df.columns:
        raw_codes = pd.to_numeric(df["type_code"], errors="coerce")
        if raw_codes.isna().any() or not set(raw_codes.unique()).issubset({0, 1, 2, 0.0, 1.0, 2.0}):
            raise ValueError("Invalid numeric values in 'type_code'; expected 0, 1, or 2.")
        return raw_codes.to_numpy(dtype=np.float64)

    type_col = "Type" if "Type" in df.columns else ("type" if "type" in df.columns else None)
    if type_col is None:
        raise ValueError("Missing machine type field: expected 'Type', 'type', or 'type_code'.")

    series = df[type_col]
    result = np.empty(len(series), dtype=np.float64)
    for i, val in enumerate(series):
        if isinstance(val, str):
            key = val.strip().upper()
            if key not in AI4I_TYPE_MAPPING:
                raise ValueError(f"Invalid AI4I Type value {val!r}; expected one of L, M, H.")
            result[i] = float(AI4I_TYPE_MAPPING[key])
        elif isinstance(val, (int, float, np.integer, np.floating)) and not pd.isna(val):
            iv = int(val)
            if float(val) != float(iv) or iv not in (0, 1, 2):
                raise ValueError(f"Invalid numeric AI4I Type value {val!r}; expected 0, 1, or 2.")
            result[i] = float(iv)
        else:
            raise ValueError(f"Invalid or missing AI4I Type value: {val!r}")
    return result


def engineer_ai4i_features(data: pd.DataFrame | dict[str, Any]) -> pd.DataFrame:
    """Build the 9 canonical leakage-free AI4I features from raw CSV or telemetry dict.

    Strictly excludes UDI, Product ID, Machine failure, TWF, HDF, PWF, OSF, and RNF.
    """
    if isinstance(data, dict):
        src = pd.DataFrame([data])
    elif isinstance(data, pd.DataFrame):
        if len(data) == 0:
            raise ValueError("Input DataFrame is empty.")
        src = data.copy()
    else:
        raise TypeError(f"Expected pd.DataFrame or dict, got {type(data).__name__}.")

    type_code = _parse_ai4i_type_series(src)

    numeric_vals: dict[str, np.ndarray] = {}
    for raw_name, canonical_name in AI4I_RAW_TO_CANONICAL.items():
        if canonical_name in src.columns:
            col_name = canonical_name
        elif raw_name in src.columns:
            col_name = raw_name
        else:
            raise ValueError(
                f"Missing required AI4I sensor '{canonical_name}' (or '{raw_name}')."
            )
        series = pd.to_numeric(src[col_name], errors="coerce")
        arr = series.to_numpy(dtype=np.float64)
        if not np.all(np.isfinite(arr)):
            raise ValueError(f"Non-numeric or non-finite values detected in '{col_name}'.")
        numeric_vals[canonical_name] = arr

    air_temp = numeric_vals["air_temp"]
    process_temp = numeric_vals["process_temp"]
    rpm = numeric_vals["rpm"]
    torque = numeric_vals["torque"]
    tool_wear = numeric_vals["tool_wear"]

    out = pd.DataFrame(
        {
            "type_code": type_code,
            "air_temp": air_temp,
            "process_temp": process_temp,
            "rpm": rpm,
            "torque": torque,
            "tool_wear": tool_wear,
            "temp_diff": process_temp - air_temp,
            "mech_power": torque * rpm,
            "wear_torque": tool_wear * torque,
        },
        index=src.index,
        dtype=np.float64,
    )
    out = out[AI4I_FEATURE_COLS]
    if not np.all(np.isfinite(out.to_numpy())):
        raise ValueError("Non-finite values generated in AI4I engineered features.")
    return out


def build_ai4i_targets(
    df: pd.DataFrame,
) -> tuple[pd.Series, pd.Series, pd.Series]:
    """Build binary target, 5-class target with deterministic priority, and valid mask.

    - Machine failure == 0 (including RNF == 1 rows) -> class 0 ('Normal'), valid=True.
    - Machine failure == 1 with >=1 flag in (TWF, PWF, OSF, HDF) -> first flag in
      AI4I_MULTICLASS_PRIORITY order (classes 1..4), valid=True.
    - Machine failure == 1 with TWF==HDF==PWF==OSF==0 (9 anomalous rows) ->
      y_binary=1, y_multiclass=-1, multiclass_valid_mask=False.
    """
    required = ["Machine failure", "TWF", "HDF", "PWF", "OSF"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"Missing required AI4I target columns: {missing}")

    y_binary = df["Machine failure"].astype(np.int64).rename("y_binary")
    y_multiclass = pd.Series(0, index=df.index, dtype=np.int64, name="y_multiclass")
    valid_mask = pd.Series(True, index=df.index, dtype=bool, name="multiclass_valid_mask")

    fail_mask = y_binary == 1
    assigned = pd.Series(False, index=df.index, dtype=bool)
    for flag in AI4I_MULTICLASS_PRIORITY:
        hit = fail_mask & (~assigned) & (df[flag].astype(np.int64) == 1)
        y_multiclass.loc[hit] = AI4I_CLASS_TO_IDX[flag]
        assigned |= hit

    anomaly_mask = fail_mask & (~assigned)
    y_multiclass.loc[anomaly_mask] = -1
    valid_mask.loc[anomaly_mask] = False

    return y_binary, y_multiclass, valid_mask


def split_ai4i_stratified(
    df: pd.DataFrame,
    val_size: float = 0.15,
    test_size: float = 0.15,
    random_state: int = 42,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Stratified 70/15/15 split preserving original disjoint indices and all 5 classes."""
    if val_size <= 0.0 or test_size <= 0.0 or (val_size + test_size) >= 1.0:
        raise ValueError(
            f"Invalid split sizes: val_size={val_size}, test_size={test_size}."
        )

    _, y_multi, _ = build_ai4i_targets(df)
    holdout_size = val_size + test_size
    train_idx, temp_idx = train_test_split(
        df.index,
        test_size=holdout_size,
        stratify=y_multi,
        random_state=random_state,
    )
    rel_test_size = test_size / holdout_size
    val_idx, test_idx = train_test_split(
        temp_idx,
        test_size=rel_test_size,
        stratify=y_multi.loc[temp_idx],
        random_state=random_state,
    )

    s_tr, s_va, s_te = set(train_idx), set(val_idx), set(test_idx)
    if not (s_tr.isdisjoint(s_va) and s_tr.isdisjoint(s_te) and s_va.isdisjoint(s_te)):
        raise RuntimeError("AI4I train/val/test split indices overlap.")

    expected_classes = set(range(len(AI4I_CLASS_NAMES)))
    for name, idx in (("train", train_idx), ("val", val_idx), ("test", test_idx)):
        present = set(int(c) for c in y_multi.loc[idx].unique() if int(c) >= 0)
        if not expected_classes.issubset(present):
            raise RuntimeError(
                f"AI4I '{name}' split is missing classes: {expected_classes - present}"
            )

    return df.loc[train_idx].copy(), df.loc[val_idx].copy(), df.loc[test_idx].copy()
