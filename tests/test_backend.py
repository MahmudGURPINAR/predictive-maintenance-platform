"""Pytest suite for FastAPI REST, WebSocket, SQLite WAL, and ESP32 backend contracts."""

from __future__ import annotations

from pathlib import Path

from backend.verify_backend import (
    ML_ARTIFACT_REL_PATHS,
    _VerificationContext,
    check_health_cors_and_startup,
    check_latency_and_ml_invariance,
    check_simulator_hook_and_disk_persistence,
    check_telemetry_esp32_and_alarms,
    check_websocket_live_stream,
    check_whatif_cost_and_metrics,
)


def test_health_cors_and_startup(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_health_cors_and_startup(project_root=project_root, _ctx=backend_ctx)
    assert res["ml_artifacts_hashed"] == len(ML_ARTIFACT_REL_PATHS)
    assert res["nasa_model"] == "lstm"
    assert res["cors_origin"] == "http://localhost:5173"


def test_telemetry_esp32_and_alarms(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_telemetry_esp32_and_alarms(project_root=project_root, _ctx=backend_ctx)
    assert res["fleet_machines"] == 6
    assert res["alarms_persisted"] >= 2
    assert res["invalid_422_rejected"] == 3


def test_websocket_live_stream(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_websocket_live_stream(project_root=project_root, _ctx=backend_ctx)
    assert res["ping_pong"] is True
    assert res["events_received"] == ["snapshot", "pong", "alarm", "telemetry_update"]


def test_whatif_cost_and_metrics(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_whatif_cost_and_metrics(project_root=project_root, _ctx=backend_ctx)
    assert len(res["model_metrics_sections"]) == 4
    assert res["cost_default"]["savings_amount"] > 0.0
    assert res["cost_high_fn"]["savings_amount"] > 0.0


def test_simulator_hook_and_disk_persistence(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_simulator_hook_and_disk_persistence(
        project_root=project_root,
        _ctx=backend_ctx,
    )
    assert res["wal_journal_mode"] == "wal"
    assert res["restart_alarms_preserved"] == 1
    assert res["windows_cleanup_ok"] is True


def test_latency_and_ml_invariance(
    project_root: Path,
    backend_ctx: _VerificationContext,
) -> None:
    res = check_latency_and_ml_invariance(project_root=project_root, _ctx=backend_ctx)
    assert res["motor_a_avg_ms"] < 150.0
    assert res["motor_b_avg_ms"] < 150.0
    assert res["ml_sha256_verified"] == len(ML_ARTIFACT_REL_PATHS)
    assert res["default_db_exists"] is False
