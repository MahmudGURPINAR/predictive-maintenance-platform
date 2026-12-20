"""Pytest suite for live fleet replay simulator, WebSocket streaming, and CLI/ESP32 modes."""

from __future__ import annotations

from pathlib import Path

from simulator.verify_simulator import (
    ML_ARTIFACT_REL_PATHS,
    _VerificationContext,
    check_external_cli_http_native_and_esp32,
    check_graceful_shutdown_zero_leaks,
    check_integrated_live_ws_and_control,
    check_ml_invariance_and_clean_workspace,
    check_profiles_and_protocol,
    check_wrap_around_and_noloop,
)


def test_profiles_and_protocol(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_profiles_and_protocol(project_root=project_root, _ctx=simulator_ctx)
    assert res["ml_artifacts_hashed"] == len(ML_ARTIFACT_REL_PATHS)
    assert res["machines"] == 6
    assert res["total_records"] == 945
    assert res["protocol_satisfied"] is True


def test_integrated_live_ws_and_control(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_integrated_live_ws_and_control(
        project_root=project_root,
        _ctx=simulator_ctx,
    )
    assert res["ws_machines_count"] == 6
    assert res["reset_clean"] is True
    assert res["count_after_resume"] > res["count_at_pause"]


def test_wrap_around_and_noloop(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_wrap_around_and_noloop(project_root=project_root, _ctx=simulator_ctx)
    assert res["sensors_immutable"] is True
    assert res["noloop_packets"] == 120
    assert res["noloop_after_end"] == 0


def test_external_cli_http_native_and_esp32(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_external_cli_http_native_and_esp32(
        project_root=project_root,
        _ctx=simulator_ctx,
    )
    assert res["native_http_ok"] == 12
    assert res["esp32_http_ok"] == 12
    assert res["esp32_routing_verified"] is True
    assert res["cli_help_rc"] == 0


def test_graceful_shutdown_zero_leaks(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_graceful_shutdown_zero_leaks(
        project_root=project_root,
        _ctx=simulator_ctx,
    )
    assert res["wal_journal_mode"] == "wal"
    assert res["leaked_tasks"] == 0
    assert res["windows_cleanup_ok"] is True


def test_ml_invariance_and_clean_workspace(
    project_root: Path,
    simulator_ctx: _VerificationContext,
) -> None:
    res = check_ml_invariance_and_clean_workspace(
        project_root=project_root,
        _ctx=simulator_ctx,
    )
    assert res["ml_sha256_verified"] == len(ML_ARTIFACT_REL_PATHS)
    assert res["default_db_exists"] is False
    assert res["stray_db_files"] == 0
