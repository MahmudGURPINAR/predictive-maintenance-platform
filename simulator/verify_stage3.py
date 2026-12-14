"""End-to-end Stage 3 Live Fleet Simulator, Integrated FastAPI/WS, and CLI/ESP32 verifier.

Runs 6 verification suites against isolated temporary disk SQLite WAL databases
with zero repository side effects and strict SHA-256 read-only protection over
all 16 Stage 1 ML/report/profile artifacts.

Usage:
    python -m simulator.verify_stage3
    python -m simulator.verify_stage3 --json
    python -m simulator.verify_stage3 --project-root <path> --json
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
import warnings
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import text

# Support both `python -m simulator.verify_stage3` and `python simulator/verify_stage3.py`
PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.database import DEFAULT_DB_PATH
from backend.engine import PredictiveMaintenanceEngine
from backend.main import SimulatorControllerProtocol, create_app
from simulator.replay_stream import (
    EXPECTED_MACHINE_IDS,
    FleetReplaySimulator,
    load_fleet_profiles,
    run_cli_stream,
)

with warnings.catch_warnings():
    warnings.filterwarnings(
        "ignore",
        message=r".*httpx.*starlette\.testclient.*",
    )
    from fastapi.testclient import TestClient

STAGE1_ARTIFACT_REL_PATHS: tuple[str, ...] = (
    # ml/models/ (11)
    "ml/models/nasa_best_model.pt",
    "ml/models/nasa_lstm_model.pt",
    "ml/models/nasa_best_tree_model.joblib",
    "ml/models/nasa_tree_explainer.joblib",
    "ml/models/nasa_scaler.joblib",
    "ml/models/nasa_metadata.json",
    "ml/models/ai4i_binary_model.joblib",
    "ml/models/ai4i_multiclass_model.joblib",
    "ml/models/ai4i_tree_explainer.joblib",
    "ml/models/ai4i_scaler.joblib",
    "ml/models/ai4i_metadata.json",
    # ml/reports/ (3)
    "ml/reports/metrics.json",
    "ml/reports/cost_curve.json",
    "ml/reports/confusion_matrices.json",
    # data/processed/ (2)
    "data/processed/nasa_sim_profiles.json",
    "data/processed/ai4i_sim_profiles.json",
)

_DB_SUFFIXES: tuple[str, ...] = (".db", ".sqlite", ".sqlite3", ".db-wal", ".db-shm")


# =============================================================================
# Shared Helpers & Isolated Verification Context
# =============================================================================


def _sha256_file(path: Path) -> str:
    if not path.is_file():
        raise FileNotFoundError(f"Required Stage 1 artifact not found: {path}")
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _snapshot_stage1_hashes(project_root: Path) -> dict[str, str]:
    return {
        rel: _sha256_file(project_root / rel) for rel in STAGE1_ARTIFACT_REL_PATHS
    }


def _assert_strict_json(obj: Any) -> None:
    json.dumps(obj, allow_nan=False)


def _make_temp_db_url(temp_dir: Path, filename: str) -> tuple[Path, str]:
    db_path = temp_dir / filename
    return db_path, f"sqlite:///{db_path.as_posix()}"


def _find_stray_db_files(directory: Path) -> list[str]:
    if not directory.is_dir():
        return []
    return sorted(
        p.name
        for p in directory.iterdir()
        if p.is_file() and any(p.name.endswith(ext) for ext in _DB_SUFFIXES)
    )


@dataclass
class _VerificationContext:
    project_root: Path
    temp_dir: Path
    initial_hashes: dict[str, str] = field(default_factory=dict)
    shared_engine: PredictiveMaintenanceEngine | None = None


# =============================================================================
# 6 Verification Suites
# =============================================================================


def check_profiles_and_protocol(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 1: Stage 1 SHA-256 baseline, 6 unseen profiles (945 records), protocol & clean DB."""
    root = Path(project_root).resolve()
    initial_hashes = _snapshot_stage1_hashes(root)
    if _ctx is not None:
        _ctx.initial_hashes = initial_hashes

    if DEFAULT_DB_PATH.exists():
        raise RuntimeError(
            f"Default database file already exists in workspace: {DEFAULT_DB_PATH}"
        )

    profiles = load_fleet_profiles(project_root=root)
    machine_ids = tuple(p.machine_id for p in profiles)
    if machine_ids != EXPECTED_MACHINE_IDS:
        raise AssertionError(
            f"Unexpected profile ordering/IDs: {machine_ids} != {EXPECTED_MACHINE_IDS}"
        )

    total_records = sum(len(p.records) for p in profiles)
    if total_records != 945:
        raise AssertionError(f"Expected 945 unseen test records, got {total_records}")

    async def _noop_ingest(_payload: Any) -> None:
        return None

    sim = FleetReplaySimulator(ingest_fn=_noop_ingest, project_root=root)
    if not isinstance(sim, SimulatorControllerProtocol):
        raise AssertionError("FleetReplaySimulator does not satisfy SimulatorControllerProtocol.")
    if sim.get_active_machine_count() != 6:
        raise AssertionError(
            f"Expected 6 active machines, got {sim.get_active_machine_count()}"
        )
    if sim.state != "idle" or sim.get_metrics()["task_running"] is not False:
        raise AssertionError(
            f"Simulator must initialize idle with zero running tasks: {sim.get_metrics()}"
        )

    return {
        "stage1_artifacts_hashed": len(initial_hashes),
        "machines": len(profiles),
        "total_records": total_records,
        "protocol_satisfied": True,
        "default_db_exists": False,
    }


def check_integrated_live_ws_and_control(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 2: Integrated FastAPI default simulator, live WS /ws/live, speed/pause/resume/reset."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s3_c2_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        _, db_url = _make_temp_db_url(ctx.temp_dir, "suite2_integrated_wal.db")
        app = create_app(
            database_url=db_url,
            project_root=root,
            engine=ctx.shared_engine,
        )

        with TestClient(app) as client:
            if ctx.shared_engine is None:
                ctx.shared_engine = app.state.engine

            # Initial idle check (must NOT auto-start)
            st0 = client.get("/api/v1/simulator/status")
            if st0.status_code != 200:
                raise AssertionError(f"GET /api/v1/simulator/status failed: HTTP {st0.status_code}")
            st0_body = st0.json()
            if not (
                st0_body["state"] == "idle"
                and st0_body["speed"] == 1
                and st0_body["controller_attached"] is True
                and st0_body["active_machines"] == 6
            ):
                raise AssertionError(f"Unexpected initial simulator status: {st0_body}")

            if client.get("/api/v1/fleet").json()["machine_count"] != 0:
                raise AssertionError("Fleet must be empty before simulator is started.")

            # Connect live WS /ws/live and start 10x stream
            ws_machines: set[str] = set()
            ws_event_types: set[str] = set()
            telemetry_events = 0

            with client.websocket_connect("/ws/live") as ws:
                snap = ws.receive_json()
                if snap.get("event") != "snapshot":
                    raise AssertionError(f"Expected initial WS snapshot, got: {snap}")
                snap_sim = snap["payload"]["simulator"]
                if not (
                    snap_sim["controller_attached"] is True
                    and snap_sim["active_machines"] == 6
                    and snap_sim["state"] == "idle"
                ):
                    raise AssertionError(f"Unexpected WS snapshot simulator state: {snap_sim}")

                r_start = client.post(
                    "/api/v1/simulator/control",
                    json={"action": "start", "speed": 10},
                )
                if r_start.status_code != 200:
                    raise AssertionError(f"Start 10x failed: HTTP {r_start.status_code} {r_start.text}")
                if r_start.json()["state"] != "running" or r_start.json()["speed"] != 10:
                    raise AssertionError(f"Unexpected start response: {r_start.json()}")

                deadline = time.monotonic() + 15.0
                while (
                    len(ws_machines) < 6 or "simulator_status" not in ws_event_types
                ) and time.monotonic() < deadline:
                    msg = ws.receive_json()
                    ev = str(msg.get("event", ""))
                    ws_event_types.add(ev)
                    if ev == "telemetry_update":
                        telemetry_events += 1
                        payload = msg["payload"]
                        mid = payload["machine_id"]
                        ws_machines.add(mid)
                        score = float(payload["health_score"])
                        if not (0.0 <= score <= 100.0):
                            raise AssertionError(f"Out-of-range health_score for {mid}: {score}")
                        if len(payload.get("top_shap", [])) != 5:
                            raise AssertionError(f"Expected 5 SHAP items for {mid}.")
                        recipe = payload.get("recipe", {})
                        if not recipe.get("title") or not recipe.get("actions"):
                            raise AssertionError(f"Missing Turkish recipe for {mid}: {recipe}")

            if ws_machines != set(EXPECTED_MACHINE_IDS):
                raise AssertionError(
                    f"Did not receive all 6 machines on WS within 15s: {sorted(ws_machines)}"
                )
            if "simulator_status" not in ws_event_types:
                raise AssertionError(f"Missing simulator_status WS event: {sorted(ws_event_types)}")

            fleet = client.get("/api/v1/fleet").json()
            if fleet["machine_count"] != 6:
                raise AssertionError(f"Expected fleet machine_count=6, got {fleet['machine_count']}")
            recent = client.get("/api/v1/telemetry/recent", params={"limit": 500}).json()
            if recent["count"] < 6:
                raise AssertionError(f"Expected >= 6 recent telemetry rows, got {recent['count']}")

            # Speed change to 5x
            r_sp5 = client.post(
                "/api/v1/simulator/control",
                json={"action": "start", "speed": 5},
            )
            if r_sp5.status_code != 200 or r_sp5.json()["speed"] != 5 or r_sp5.json()["state"] != "running":
                raise AssertionError(f"Speed change to 5x failed: {r_sp5.text}")

            # Pause & verify zero leaked writes during pause
            r_pause = client.post("/api/v1/simulator/control", json={"action": "pause"})
            if r_pause.status_code != 200 or r_pause.json()["state"] != "paused":
                raise AssertionError(f"Pause failed: {r_pause.text}")

            count_at_pause = client.get(
                "/api/v1/telemetry/recent", params={"limit": 500}
            ).json()["count"]
            time.sleep(0.35)
            count_after_pause = client.get(
                "/api/v1/telemetry/recent", params={"limit": 500}
            ).json()["count"]
            if count_after_pause != count_at_pause:
                raise AssertionError(
                    f"Telemetry written while paused: {count_at_pause} -> {count_after_pause}"
                )

            # Resume at 10x and verify stream advances
            r_resume = client.post(
                "/api/v1/simulator/control",
                json={"action": "start", "speed": 10},
            )
            if r_resume.status_code != 200 or r_resume.json()["state"] != "running":
                raise AssertionError(f"Resume 10x failed: {r_resume.text}")

            count_after_resume = count_at_pause
            resume_deadline = time.monotonic() + 5.0
            while time.monotonic() < resume_deadline:
                count_after_resume = client.get(
                    "/api/v1/telemetry/recent", params={"limit": 500}
                ).json()["count"]
                if count_after_resume > count_at_pause:
                    break
                time.sleep(0.05)
            if count_after_resume <= count_at_pause:
                raise AssertionError(
                    f"Telemetry did not advance after resume: stayed at {count_at_pause}"
                )

            # Direct reset WHILE running at 10x (no pause first -> verifies race-free cleanup)
            r_reset = client.post("/api/v1/simulator/control", json={"action": "reset"})
            if r_reset.status_code != 200 or r_reset.json()["state"] != "idle":
                raise AssertionError(f"Reset failed: {r_reset.text}")

            time.sleep(0.25)
            st_after = client.get("/api/v1/simulator/status").json()
            fleet_after = client.get("/api/v1/fleet").json()
            alarms_after = client.get("/api/v1/alarms").json()
            recent_after = client.get("/api/v1/telemetry/recent", params={"limit": 500}).json()
            if not (
                st_after["state"] == "idle"
                and fleet_after["machine_count"] == 0
                and alarms_after["total"] == 0
                and recent_after["count"] == 0
            ):
                raise AssertionError(
                    f"Post-reset state not completely clean: status={st_after}, "
                    f"fleet={fleet_after['machine_count']}, alarms={alarms_after['total']}, "
                    f"recent={recent_after['count']}"
                )

        return {
            "ws_machines_count": len(ws_machines),
            "ws_event_types": sorted(ws_event_types),
            "telemetry_events": telemetry_events,
            "count_at_pause": count_at_pause,
            "count_after_resume": count_after_resume,
            "reset_clean": True,
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_wrap_around_and_noloop(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 3: Heterogeneous 6-machine wrap-around (220 ticks), immutability & loop=False."""
    root = Path(project_root).resolve()

    async def _run() -> dict[str, Any]:
        async def _mutating_ingest(payload: Any) -> None:
            # Mutate delivered payload sensors to prove source profile records remain immutable
            payload.sensors["__stage3_mutation_probe__"] = 999.0

        sim_loop = FleetReplaySimulator(
            ingest_fn=_mutating_ingest,
            project_root=root,
            loop=True,
        )
        initial_first_sensors = {
            p.machine_id: dict(p.records[0]["sensors"]) for p in sim_loop.profiles
        }

        ticks_driven = 220
        for tick_idx in range(ticks_driven):
            emitted = await sim_loop.step_once()
            if emitted != 6:
                raise AssertionError(
                    f"Expected 6 packets on tick {tick_idx + 1}, got {emitted}"
                )

        wraps = sim_loop.wrap_counts
        for mid in EXPECTED_MACHINE_IDS:
            if wraps.get(mid, 0) < 1:
                raise AssertionError(
                    f"Machine {mid} did not wrap cleanly after {ticks_driven} ticks: {wraps}"
                )

        for profile in sim_loop.profiles:
            current_first = profile.records[0]["sensors"]
            if current_first != initial_first_sensors[profile.machine_id]:
                raise AssertionError(
                    f"Source profile sensors mutated for {profile.machine_id}!"
                )
            if "__stage3_mutation_probe__" in current_first:
                raise AssertionError(
                    f"Mutation probe leaked into source profile {profile.machine_id}!"
                )

        # Non-loop mode: MCH-004 (120 records) must emit 120 packets then 0 on 121st tick
        async def _noop_ingest(_payload: Any) -> None:
            return None

        sim_noloop = FleetReplaySimulator(
            ingest_fn=_noop_ingest,
            project_root=root,
            loop=False,
            machine_filter=["MCH-004"],
        )
        for i in range(120):
            n = await sim_noloop.step_once()
            if n != 1:
                raise AssertionError(f"Expected 1 packet on non-loop tick {i + 1}, got {n}")

        after_end = await sim_noloop.step_once()
        if after_end != 0 or not sim_noloop.is_exhausted or sim_noloop.packets_emitted != 120:
            raise AssertionError(
                f"Non-loop termination failed: after_end={after_end}, "
                f"exhausted={sim_noloop.is_exhausted}, packets={sim_noloop.packets_emitted}"
            )

        return {
            "ticks_driven": ticks_driven,
            "total_packets": sim_loop.packets_emitted,
            "wrap_counts": wraps,
            "sensors_immutable": True,
            "noloop_packets": sim_noloop.packets_emitted,
            "noloop_after_end": after_end,
        }

    return asyncio.run(_run())


def check_external_cli_http_native_and_esp32(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 4: External HTTP CLI stream (native + iot_esp32) & `--help` subprocess."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s3_c4_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        _, db_url = _make_temp_db_url(ctx.temp_dir, "suite4_external_cli_wal.db")

        async def _run_http_modes() -> dict[str, Any]:
            app = create_app(
                database_url=db_url,
                project_root=root,
                engine=ctx.shared_engine,
                attach_default_simulator=False,
            )
            async with app.router.lifespan_context(app):
                if ctx.shared_engine is None:
                    ctx.shared_engine = app.state.engine

                transport = httpx.ASGITransport(app=app)
                async with httpx.AsyncClient(
                    transport=transport, base_url="http://testserver"
                ) as client:
                    # 1) Native source_mode
                    native_summary = await run_cli_stream(
                        speed=10,
                        max_ticks=2,
                        source_mode="native",
                        loop=True,
                        project_root=root,
                        base_interval_sec=0.01,
                        http_client=client,
                    )
                    if not (
                        native_summary["ticks_emitted"] == 2
                        and native_summary["packets_emitted"] == 12
                        and native_summary["http_ok"] == 12
                        and native_summary["http_errors"] == 0
                    ):
                        raise AssertionError(f"Native CLI stream failed: {native_summary}")

                    fleet_native = (await client.get("/api/v1/fleet")).json()
                    if fleet_native["machine_count"] != 6 or set(
                        fleet_native["machines"].keys()
                    ) != set(EXPECTED_MACHINE_IDS):
                        raise AssertionError(
                            f"Native CLI fleet mismatch: {fleet_native['machine_count']}"
                        )

                    # Clear before iot_esp32 mode verification
                    reset_resp = await client.post(
                        "/api/v1/simulator/control", json={"action": "reset"}
                    )
                    if reset_resp.status_code != 200:
                        raise AssertionError(f"Reset before ESP32 test failed: {reset_resp.text}")

                    # 2) Hardware-agnostic iot_esp32 source_mode
                    esp32_summary = await run_cli_stream(
                        speed=10,
                        max_ticks=2,
                        source_mode="iot_esp32",
                        loop=True,
                        project_root=root,
                        base_interval_sec=0.01,
                        http_client=client,
                    )
                    if not (
                        esp32_summary["ticks_emitted"] == 2
                        and esp32_summary["packets_emitted"] == 12
                        and esp32_summary["http_ok"] == 12
                        and esp32_summary["http_errors"] == 0
                    ):
                        raise AssertionError(f"ESP32 CLI stream failed: {esp32_summary}")

                    fleet_esp32 = (await client.get("/api/v1/fleet")).json()
                    if fleet_esp32["machine_count"] != 6:
                        raise AssertionError(
                            f"ESP32 CLI fleet mismatch: {fleet_esp32['machine_count']}"
                        )
                    machines = fleet_esp32["machines"]
                    for mid in ("MCH-001", "MCH-002", "MCH-003"):
                        if (
                            machines[mid]["source_type"] != "iot_esp32"
                            or machines[mid]["routed_engine"] != "nasa_rul"
                        ):
                            raise AssertionError(
                                f"ESP32 routing failed for {mid}: {machines[mid]}"
                            )
                    for mid in ("MCH-004", "MCH-005", "MCH-006"):
                        if (
                            machines[mid]["source_type"] != "iot_esp32"
                            or machines[mid]["routed_engine"] != "ai4i_fault"
                        ):
                            raise AssertionError(
                                f"ESP32 routing failed for {mid}: {machines[mid]}"
                            )

                    return {
                        "native_http_ok": native_summary["http_ok"],
                        "native_avg_ms": native_summary["avg_request_ms"],
                        "esp32_http_ok": esp32_summary["http_ok"],
                        "esp32_avg_ms": esp32_summary["avg_request_ms"],
                        "esp32_routing_verified": True,
                    }

        http_details = asyncio.run(_run_http_modes())

        # 3) Subprocess `--help` verification (exit code 0, empty stderr)
        help_proc = subprocess.run(
            [sys.executable, "-m", "simulator.replay_stream", "--help"],
            cwd=str(PROJECT_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        if help_proc.returncode != 0:
            raise AssertionError(
                f"CLI --help exited with code {help_proc.returncode}: {help_proc.stderr}"
            )
        if help_proc.stderr.strip():
            raise AssertionError(f"CLI --help produced non-empty stderr: {help_proc.stderr!r}")
        for flag in (
            "--base-url",
            "--speed",
            "--max-ticks",
            "--source-mode",
            "--machines",
            "--no-loop",
            "--interval",
        ):
            if flag not in help_proc.stdout:
                raise AssertionError(f"CLI --help missing expected flag: {flag}")

        http_details["cli_help_rc"] = help_proc.returncode
        http_details["cli_help_stderr_empty"] = True
        return http_details
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_graceful_shutdown_zero_leaks(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 5: Graceful lifespan shutdown while running at 10x on disk WAL SQLite (0 task leaks)."""
    root = Path(project_root).resolve()
    shutdown_dir = Path(tempfile.mkdtemp(prefix="pdm_s3_shutdown_wal_"))
    wal_db = shutdown_dir / "shutdown_wal.db"
    wal_url = f"sqlite:///{wal_db.as_posix()}"

    try:
        shared_engine = _ctx.shared_engine if _ctx is not None else None
        if shared_engine is not None:
            shared_engine.reset_runtime_state()

        async def _run_shutdown() -> dict[str, Any]:
            app = create_app(
                database_url=wal_url,
                project_root=root,
                engine=shared_engine,
            )
            journal_mode = ""
            packets_before_exit = 0

            async with app.router.lifespan_context(app):
                if _ctx is not None and _ctx.shared_engine is None:
                    _ctx.shared_engine = app.state.engine

                with app.state.db.engine.connect() as conn:
                    journal_mode = str(
                        conn.execute(text("PRAGMA journal_mode;")).scalar_one()
                    ).lower()
                if journal_mode != "wal":
                    raise AssertionError(f"Expected SQLite WAL mode, got {journal_mode!r}")

                transport = httpx.ASGITransport(app=app)
                async with httpx.AsyncClient(
                    transport=transport, base_url="http://testserver"
                ) as client:
                    r_start = await client.post(
                        "/api/v1/simulator/control",
                        json={"action": "start", "speed": 10},
                    )
                    if r_start.status_code != 200:
                        raise AssertionError(f"Start 10x failed: {r_start.text}")

                    ctrl = app.state.simulator._controller
                    if ctrl is None:
                        raise AssertionError("Default simulator controller was not attached.")

                    deadline = time.monotonic() + 10.0
                    while ctrl.packets_emitted < 6 and time.monotonic() < deadline:
                        await asyncio.sleep(0.05)

                    packets_before_exit = ctrl.packets_emitted
                    if packets_before_exit < 6:
                        raise AssertionError(
                            f"Expected >= 6 packets before shutdown, got {packets_before_exit}"
                        )
                    if app.state.simulator.state != "running":
                        raise AssertionError(
                            f"Expected simulator running before exit, got {app.state.simulator.state!r}"
                        )
                # Exit lifespan_context while simulator is STILL running at 10x!

            state_after = app.state.simulator.state
            ctrl_after = app.state.simulator._controller
            task_running_after = (
                bool(ctrl_after.get_metrics()["task_running"])
                if ctrl_after is not None
                else False
            )
            leaked_tasks = len(
                [t for t in asyncio.all_tasks() if t.get_name() == "fleet-replay-simulator"]
            )
            if state_after != "idle" or task_running_after or leaked_tasks != 0:
                raise AssertionError(
                    f"Shutdown leak detected: state={state_after!r}, "
                    f"task_running={task_running_after}, leaked_tasks={leaked_tasks}"
                )

            return {
                "wal_journal_mode": journal_mode,
                "packets_before_exit": packets_before_exit,
                "state_after_shutdown": state_after,
                "task_running_after_shutdown": task_running_after,
                "leaked_tasks": leaked_tasks,
            }

        details = asyncio.run(_run_shutdown())

        # Explicitly verify Windows cleanup without WinError 32 file locks
        shutil.rmtree(shutdown_dir)
        if shutdown_dir.exists():
            raise AssertionError(f"Failed to delete temporary WAL directory: {shutdown_dir}")

        details["windows_cleanup_ok"] = True
        return details
    finally:
        if shutdown_dir.exists():
            shutil.rmtree(shutdown_dir, ignore_errors=True)


def check_stage1_invariance_and_clean_workspace(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 6: Verify 16/16 Stage 1 SHA-256 invariance and zero stray DB files in workspace."""
    root = Path(project_root).resolve()
    current_hashes = _snapshot_stage1_hashes(root)

    if _ctx is not None:
        if not _ctx.initial_hashes:
            raise RuntimeError("Missing initial Stage 1 SHA-256 baseline hashes.")
        drifted = [
            rel
            for rel, old_h in _ctx.initial_hashes.items()
            if current_hashes.get(rel) != old_h
        ]
        if drifted:
            raise AssertionError(f"Stage 1 artifacts mutated during verification: {drifted}")

    if DEFAULT_DB_PATH.exists():
        raise AssertionError(
            f"Workspace polluted with default DB file: {DEFAULT_DB_PATH}"
        )

    stray_backend = _find_stray_db_files(root / "backend")
    stray_sim = _find_stray_db_files(root / "simulator")
    stray_all = [f"backend/{f}" for f in stray_backend] + [
        f"simulator/{f}" for f in stray_sim
    ]
    if stray_all:
        raise AssertionError(f"Stray SQLite artifacts detected in workspace: {stray_all}")

    return {
        "stage1_sha256_verified": len(current_hashes),
        "default_db_exists": False,
        "stray_db_files": 0,
    }


# =============================================================================
# Runner & CLI
# =============================================================================


def run_all_checks(project_root: str | Path = PROJECT_ROOT) -> dict[str, Any]:
    """Execute all 6 Stage 3 verification suites and return a strict-JSON report."""
    root = Path(project_root).resolve()
    t_total = time.perf_counter()

    suites = (
        ("check_profiles_and_protocol", check_profiles_and_protocol),
        ("check_integrated_live_ws_and_control", check_integrated_live_ws_and_control),
        ("check_wrap_around_and_noloop", check_wrap_around_and_noloop),
        ("check_external_cli_http_native_and_esp32", check_external_cli_http_native_and_esp32),
        ("check_graceful_shutdown_zero_leaks", check_graceful_shutdown_zero_leaks),
        ("check_stage1_invariance_and_clean_workspace", check_stage1_invariance_and_clean_workspace),
    )

    results: list[dict[str, Any]] = []
    passed_count = 0

    with tempfile.TemporaryDirectory(prefix="pdm_verify_stage3_") as tmp_name:
        ctx = _VerificationContext(project_root=root, temp_dir=Path(tmp_name))
        for name, fn in suites:
            t0 = time.perf_counter()
            try:
                details = fn(project_root=root, _ctx=ctx)
                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                results.append(
                    {
                        "name": name,
                        "passed": True,
                        "elapsed_ms": elapsed_ms,
                        "details": details,
                    }
                )
                passed_count += 1
            except Exception as exc:
                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                results.append(
                    {
                        "name": name,
                        "passed": False,
                        "elapsed_ms": elapsed_ms,
                        "error": f"{type(exc).__name__}: {exc}",
                    }
                )

    total_ms = round((time.perf_counter() - t_total) * 1000.0, 2)
    report: dict[str, Any] = {
        "passed": passed_count == len(suites),
        "checks_passed": passed_count,
        "checks_total": len(suites),
        "elapsed_ms": total_ms,
        "checks": results,
    }
    _assert_strict_json(report)
    return report


def _format_check_summary(check: dict[str, Any]) -> str:
    if not check["passed"]:
        return str(check.get("error", "Unknown error"))
    name = check["name"]
    d = check["details"]
    if name == "check_profiles_and_protocol":
        return (
            f"artifacts={d['stage1_artifacts_hashed']}, fleet={d['machines']}, "
            f"records={d['total_records']}, protocol={d['protocol_satisfied']}"
        )
    if name == "check_integrated_live_ws_and_control":
        return (
            f"ws_machines={d['ws_machines_count']}/6, events={d['ws_event_types']}, "
            f"pause={d['count_at_pause']}->resume={d['count_after_resume']}, "
            f"reset_clean={d['reset_clean']}"
        )
    if name == "check_wrap_around_and_noloop":
        return (
            f"ticks={d['ticks_driven']}, packets={d['total_packets']}, "
            f"wraps=6/6 (>=1), immutable={d['sensors_immutable']}, "
            f"noloop={d['noloop_packets']}(after={d['noloop_after_end']})"
        )
    if name == "check_external_cli_http_native_and_esp32":
        return (
            f"native={d['native_http_ok']}/12 ({d['native_avg_ms']}ms), "
            f"iot_esp32={d['esp32_http_ok']}/12 ({d['esp32_avg_ms']}ms, routed={d['esp32_routing_verified']}), "
            f"cli_help_rc={d['cli_help_rc']}"
        )
    if name == "check_graceful_shutdown_zero_leaks":
        return (
            f"wal={d['wal_journal_mode']}, packets={d['packets_before_exit']}, "
            f"state={d['state_after_shutdown']}, leaked_tasks={d['leaked_tasks']}, "
            f"cleanup={d['windows_cleanup_ok']}"
        )
    if name == "check_stage1_invariance_and_clean_workspace":
        return (
            f"stage1_sha256={d['stage1_sha256_verified']}/16 unchanged, "
            f"default_db={d['default_db_exists']}, stray_dbs={d['stray_db_files']}"
        )
    return json.dumps(d, allow_nan=False)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "End-to-end Stage 3 Live Fleet Simulator, Integrated FastAPI/WS, "
            "and External HTTP/CLI (native & iot_esp32) verifier."
        )
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="json_output",
        help="Emit a single strict JSON summary object to stdout.",
    )
    parser.add_argument(
        "--project-root",
        type=str,
        default=str(PROJECT_ROOT),
        help="Repository root path containing ml/, data/, backend/, and simulator/.",
    )
    args = parser.parse_args(argv)

    report = run_all_checks(project_root=Path(args.project_root))

    if args.json_output:
        sys.stdout.write(json.dumps(report, allow_nan=False, ensure_ascii=False) + "\n")
    else:
        print(
            "=== Stage 3 End-to-End Live Fleet Simulator, WS & External CLI/ESP32 Verification ==="
        )
        for chk in report["checks"]:
            tag = "[PASS]" if chk["passed"] else "[FAIL]"
            print(
                f"{tag} {chk['name']} ({chk['elapsed_ms']}ms): {_format_check_summary(chk)}"
            )
        status = "PASSED" if report["passed"] else "FAILED"
        print(
            f"STAGE 3 VERIFICATION: {status} "
            f"({report['checks_passed']}/{report['checks_total']}) [{report['elapsed_ms']}ms]"
        )

    return 0 if report["passed"] else 1


__all__ = [
    "PROJECT_ROOT",
    "STAGE1_ARTIFACT_REL_PATHS",
    "check_external_cli_http_native_and_esp32",
    "check_graceful_shutdown_zero_leaks",
    "check_integrated_live_ws_and_control",
    "check_profiles_and_protocol",
    "check_stage1_invariance_and_clean_workspace",
    "check_wrap_around_and_noloop",
    "main",
    "run_all_checks",
]


if __name__ == "__main__":
    raise SystemExit(main())
