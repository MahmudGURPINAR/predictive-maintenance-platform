"""PyTorch LSTM regressor and portable checkpoint utilities for NASA C-MAPSS RUL.

Separated from ml/01_nasa_rul_train.py so Stage 2 backend/engine.py can cleanly
import the model definition and checkpoint loader.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn


class NASALSTMRegressor(nn.Module):
    """Multi-layer LSTM sequence regressor mapping (B, seq_len, F) -> (B,) RUL."""

    def __init__(
        self,
        input_dim: int,
        hidden_dim: int = 64,
        num_layers: int = 2,
        dropout: float = 0.2,
    ) -> None:
        super().__init__()
        if input_dim < 1:
            raise ValueError(f"input_dim must be >= 1, got {input_dim}.")
        if hidden_dim < 1:
            raise ValueError(f"hidden_dim must be >= 1, got {hidden_dim}.")
        if num_layers < 1:
            raise ValueError(f"num_layers must be >= 1, got {num_layers}.")

        self.input_dim = int(input_dim)
        self.hidden_dim = int(hidden_dim)
        self.num_layers = int(num_layers)
        self.dropout = float(dropout)

        lstm_dropout = self.dropout if self.num_layers > 1 else 0.0
        self.lstm = nn.LSTM(
            input_size=self.input_dim,
            hidden_size=self.hidden_dim,
            num_layers=self.num_layers,
            batch_first=True,
            dropout=lstm_dropout,
        )
        self.head = nn.Sequential(
            nn.Linear(self.hidden_dim, 32),
            nn.ReLU(),
            nn.Dropout(0.1),
            nn.Linear(32, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.lstm(x)
        last_hidden = out[:, -1, :]
        pred = self.head(last_hidden).squeeze(-1)
        return pred


def save_nasa_lstm_checkpoint(
    model: NASALSTMRegressor,
    path: str | Path,
    input_dim: int,
    hidden_dim: int,
    num_layers: int,
    dropout: float,
    seq_len: int,
    extra_meta: dict[str, Any] | None = None,
) -> Path:
    """Save CPU-portable state_dict and architecture hyperparameters."""
    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    cpu_state_dict = {
        key: tensor.detach().cpu() for key, tensor in model.state_dict().items()
    }
    payload: dict[str, Any] = {
        "state_dict": cpu_state_dict,
        "config": {
            "input_dim": int(input_dim),
            "hidden_dim": int(hidden_dim),
            "num_layers": int(num_layers),
            "dropout": float(dropout),
            "seq_len": int(seq_len),
        },
        "extra_meta": dict(extra_meta) if extra_meta is not None else {},
    }
    torch.save(payload, str(out_path))
    return out_path


def load_nasa_lstm_checkpoint(
    path: str | Path,
    device: str | torch.device | None = None,
) -> tuple[NASALSTMRegressor, dict[str, Any]]:
    """Load NASALSTMRegressor checkpoint onto target device in eval() mode."""
    ckpt_path = Path(path)
    if not ckpt_path.is_file():
        raise FileNotFoundError(f"LSTM checkpoint not found: {ckpt_path}")

    target_device = (
        torch.device(device)
        if device is not None
        else torch.device("cuda" if torch.cuda.is_available() else "cpu")
    )
    payload = torch.load(str(ckpt_path), map_location=target_device, weights_only=True)
    cfg = payload["config"]

    model = NASALSTMRegressor(
        input_dim=int(cfg["input_dim"]),
        hidden_dim=int(cfg["hidden_dim"]),
        num_layers=int(cfg["num_layers"]),
        dropout=float(cfg["dropout"]),
    ).to(target_device)
    model.load_state_dict(payload["state_dict"])
    model.eval()

    meta: dict[str, Any] = {
        "input_dim": int(cfg["input_dim"]),
        "hidden_dim": int(cfg["hidden_dim"]),
        "num_layers": int(cfg["num_layers"]),
        "dropout": float(cfg["dropout"]),
        "seq_len": int(cfg["seq_len"]),
        "device": str(target_device),
        "extra_meta": dict(payload.get("extra_meta", {})),
    }
    return model, meta


def predict_nasa_lstm(
    model: NASALSTMRegressor,
    sequences: np.ndarray,
    device: str | torch.device,
    batch_size: int = 256,
    rul_cap: float = 125.0,
) -> np.ndarray:
    """Run clipped [0.0, rul_cap] batched inference on (N, seq_len, F) sequences."""
    arr = np.asarray(sequences, dtype=np.float32)
    if arr.ndim == 2:
        arr = arr[np.newaxis, :, :]
    if arr.ndim != 3:
        raise ValueError(f"Expected 3D sequence array (N, seq_len, F), got shape {arr.shape}.")
    if arr.shape[0] == 0:
        raise ValueError("sequences cannot be empty.")
    if not np.all(np.isfinite(arr)):
        raise ValueError("Non-finite values detected in LSTM input sequences.")
    if batch_size < 1:
        raise ValueError(f"batch_size must be >= 1, got {batch_size}.")

    target_device = torch.device(device)
    model.eval()

    preds: list[np.ndarray] = []
    with torch.no_grad():
        for start in range(0, arr.shape[0], batch_size):
            batch = torch.from_numpy(arr[start : start + batch_size]).to(target_device)
            out = model(batch).detach().cpu().numpy().reshape(-1)
            preds.append(out)

    merged = np.concatenate(preds, axis=0).astype(np.float64)
    clipped = np.clip(merged, 0.0, float(rul_cap))
    if not np.all(np.isfinite(clipped)):
        raise ValueError("Non-finite predictions generated by NASALSTMRegressor.")
    return clipped
