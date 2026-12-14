"""End-to-end Stage 2 Backend, WebSocket, SQLite WAL, and ESP32 contract verifier.

Runs 6 verification suites against isolated temporary disk SQLite WAL databases
with zero repository side effects and strict SHA-256 read-only protection over
all 16 Stage 1 ML/report/profile artifacts.

Usage:
    python -m backend.verify_stage2
    python -m backend.verify_stage2 --json
    python -m backend.verify_stage2 --project-root <path> --json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import tempfile
import time
import warnings
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Support both `python -m backend.verify_stage2` and `python backend/verify_stage2.py`
PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from sqlalchemy import text

from backend.database import DEFAULT_DB_PATH
from backend.engine import PredictiveMaintenanceEngine
from backend.main import SimulatorControllerProtocol, create_app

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


def _load_strict_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(f"Required JSON file not found: {path}")

    def _reject_non_finite(token: str) -> Any:
        raise ValueError(f"Non-finite JSON constant {token!r} in {path}.")

    data = json.loads(path.read_text(encoding="utf-8"), parse_constant=_reject_non_finite)
    if not isinstance(data, dict):
        raise ValueError(f"Expected JSON object in {path}.")
    return data


def _assert_strict_json(obj: Any) -> None:
    json.dumps(obj, allow_nan=False)


def _assert_utc_iso_timestamp(value: str) -> None:
    normalized = value.replace("Z", "+00:00")
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None or dt.utcoffset() != timezone.utc.utcoffset(dt):
        raise ValueError(f"Timestamp is not timezone-aware UTC: {value!r}")


class _SpySimulatorController:
    """In-memory test spy conforming to SimulatorControllerProtocol."""

    def __init__(self, active_machines: int = 6) -> None:
        self.events: list[str] = []
        self._active_machines = active_machines

    async def start(self, speed: int) -> None:
        self.events.append(f"start:{speed}")

    async def pause(self) -> None:
        self.events.append("pause")

    async def reset(self) -> None:
        self.events.append("reset")

    async def set_speed(self, speed: int) -> None:
        self.events.append(f"set_speed:{speed}")

    def get_active_machine_count(self) -> int:
        return self._active_machines

    async def shutdown(self) -> None:
        self.events.append("shutdown")


@dataclass
class _VerificationContext:
    project_root: Path
    temp_dir: Path
    initial_hashes: dict[str, str] = field(default_factory=dict)
    shared_engine: PredictiveMaintenanceEngine | None = None
    nasa_sim: dict[str, Any] = field(default_factory=dict)
    ai4i_sim: dict[str, Any] = field(default_factory=dict)
    motor_a_latencies_ms: list[float] = field(default_factory=list)
    motor_b_latencies_ms: list[float] = field(default_factory=list)


def _ensure_profiles(ctx: _VerificationContext) -> tuple[dict[str, Any], dict[str, Any]]:
    if not ctx.nasa_sim:
        ctx.nasa_sim = _load_strict_json(
            ctx.project_root / "data" / "processed" / "nasa_sim_profiles.json"
        )
    if not ctx.ai4i_sim:
        ctx.ai4i_sim = _load_strict_json(
            ctx.project_root / "data" / "processed" / "ai4i_sim_profiles.json"
        )
    return ctx.nasa_sim, ctx.ai4i_sim


def _pick_profile(sim_data: dict[str, Any], machine_id: str) -> dict[str, Any]:
    for prof in sim_data["profiles"]:
        if str(prof["machine_id"]) == machine_id:
            return prof
    raise ValueError(f"Profile {machine_id!r} not found in simulation profiles.")


def _pick_critical_ai4i_record(sim_data: dict[str, Any]) -> dict[str, Any]:
    prof = _pick_profile(sim_data, "MCH-006")
    for rec in prof["records"]:
        if int(rec.get("true_failure", 0)) == 1 and str(rec.get("true_fault_class")) == "OSF":
            return rec
    for rec in prof["records"]:
        if int(rec.get("true_failure", 0)) == 1:
            return rec
    raise ValueError("No critical failure record found in MCH-006 profile.")


def _make_temp_db_url(temp_dir: Path, filename: str) -> tuple[Path, str]:
    db_path = temp_dir / filename
    return db_path, f"sqlite:///{db_path.as_posix()}"


# =============================================================================
# 6 Verification Suites
# =============================================================================


def check_health_cors_and_startup(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 1: Stage 1 SHA-256 baseline, lifespan startup, health & CORS."""
    root = Path(project_root).resolve()
    initial_hashes = _snapshot_stage1_hashes(root)
    if _ctx is not None:
        _ctx.initial_hashes = initial_hashes

    if DEFAULT_DB_PATH.exists():
        raise RuntimeError(
            f"Default database file already exists in workspace: {DEFAULT_DB_PATH}"
        )

    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is not None:
            tmp_dir = _ctx.temp_dir
        else:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c1_")
            tmp_dir = Path(own_tmp.name)

        _, db_url = _make_temp_db_url(tmp_dir, "suite1_health.db")
        # Real lifespan startup without prebuilt engine
        app = create_app(database_url=db_url, project_root=root)
        with TestClient(app) as client:
            h_v1 = client.get("/api/v1/health")
            h_root = client.get("/health")
            if h_v1.status_code != 200 or h_root.status_code != 200:
                raise AssertionError(
                    f"Health check failed: /api/v1/health={h_v1.status_code}, /health={h_root.status_code}"
                )
            body = h_v1.json()
            _assert_strict_json(body)
            if not (
                body["status"] == "ok"
                and body["models_loaded"] is True
                and body["database_ready"] is True
                and body["nasa_model"] == "lstm"
                and body["ai4i_binary_model"] == "xgboost_weighted"
                and body["ai4i_multiclass_model"] == "xgboost_mc"
            ):
                raise AssertionError(f"Unexpected health payload: {body}")

            cors = client.options(
                "/api/v1/telemetry",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type",
                },
            )
            if cors.status_code != 200:
                raise AssertionError(f"CORS preflight failed: HTTP {cors.status_code}")
            allow_origin = cors.headers.get("access-control-allow-origin")
            if allow_origin != "http://localhost:5173":
                raise AssertionError(
                    f"Unexpected Access-Control-Allow-Origin header: {allow_origin!r}"
                )

            if _ctx is not None:
                _ctx.shared_engine = app.state.engine

        return {
            "stage1_artifacts_hashed": len(initial_hashes),
            "nasa_model": body["nasa_model"],
            "ai4i_binary_model": body["ai4i_binary_model"],
            "ai4i_multiclass_model": body["ai4i_multiclass_model"],
            "cors_origin": allow_origin,
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_telemetry_esp32_and_alarms(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 2: NASA/AI4I/ESP32 telemetry, 422 validation, SQLite alarms & fleet."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c2_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        nasa_sim, ai4i_sim = _ensure_profiles(ctx)
        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        _, db_url = _make_temp_db_url(ctx.temp_dir, "suite2_telemetry.db")
        app = create_app(
            database_url=db_url,
            project_root=root,
            engine=ctx.shared_engine,
        )

        with TestClient(app) as client:
            if ctx.shared_engine is None:
                ctx.shared_engine = app.state.engine

            # Motor A: MCH-001 (healthy) & MCH-003 (critical — feed last 40 cycles for exact rolling parity)
            mch1_records = _pick_profile(nasa_sim, "MCH-001")["records"][-15:]
            mch3_records = _pick_profile(nasa_sim, "MCH-003")["records"][-40:]

            mch1_last: dict[str, Any] = {}
            for rec in mch1_records:
                resp = client.post(
                    "/api/v1/telemetry",
                    json={
                        "machine_id": "MCH-001",
                        "source_type": "nasa_rul",
                        "cycle": rec["cycle"],
                        "sensors": rec["sensors"],
                    },
                )
                if resp.status_code != 200:
                    raise AssertionError(f"MCH-001 telemetry failed: {resp.status_code} {resp.text}")
                mch1_last = resp.json()
                ctx.motor_a_latencies_ms.append(float(mch1_last["inference_ms"]))

            mch3_last: dict[str, Any] = {}
            for rec in mch3_records:
                resp = client.post(
                    "/api/v1/telemetry",
                    json={
                        "machine_id": "MCH-003",
                        "source_type": "nasa_rul",
                        "cycle": rec["cycle"],
                        "sensors": rec["sensors"],
                    },
                )
                if resp.status_code != 200:
                    raise AssertionError(f"MCH-003 telemetry failed: {resp.status_code} {resp.text}")
                mch3_last = resp.json()
                ctx.motor_a_latencies_ms.append(float(mch3_last["inference_ms"]))

            if mch1_last["status"] != "NORMAL" or mch3_last["status"] != "ACİL MÜDAHALE":
                raise AssertionError(
                    f"Unexpected NASA statuses: MCH-001={mch1_last['status']}, MCH-003={mch3_last['status']}"
                )
            if len(mch1_last["top_shap"]) != 5 or len(mch3_last["top_shap"]) != 5:
                raise AssertionError("Motor A did not return 5 SHAP contributors.")
            if not mch3_last["recipe"]["title"] or not mch3_last["recipe"]["actions"]:
                raise AssertionError("Motor A recipe missing title/actions.")

            # Motor B: MCH-004 (healthy) & MCH-006 (critical fault)
            mch4_recs = _pick_profile(ai4i_sim, "MCH-004")["records"][:5]
            mch4_last: dict[str, Any] = {}
            for rec in mch4_recs:
                resp = client.post(
                    "/api/v1/telemetry",
                    json={
                        "machine_id": "MCH-004",
                        "source_type": "ai4i_fault",
                        "cycle": rec["cycle"],
                        "sensors": rec["sensors"],
                    },
                )
                if resp.status_code != 200:
                    raise AssertionError(f"MCH-004 telemetry failed: {resp.status_code}")
                mch4_last = resp.json()
                ctx.motor_b_latencies_ms.append(float(mch4_last["inference_ms"]))

            mch6_crit = _pick_critical_ai4i_record(ai4i_sim)
            resp_mch6 = client.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "MCH-006",
                    "source_type": "ai4i_fault",
                    "cycle": mch6_crit["cycle"],
                    "sensors": mch6_crit["sensors"],
                },
            )
            if resp_mch6.status_code != 200:
                raise AssertionError(f"MCH-006 telemetry failed: {resp_mch6.status_code}")
            mch6_last = resp_mch6.json()
            ctx.motor_b_latencies_ms.append(float(mch6_last["inference_ms"]))

            if mch4_last["status"] != "NORMAL" or mch6_last["status"] != "ACİL MÜDAHALE":
                raise AssertionError(
                    f"Unexpected AI4I statuses: MCH-004={mch4_last['status']}, MCH-006={mch6_last['status']}"
                )
            if len(mch6_last["top_shap"]) != 5 or mch6_last["optimal_threshold"] != 0.09:
                raise AssertionError("Motor B SHAP or optimal_threshold contract mismatch.")

            # External iot_esp32 routing (AI4I + NASA)
            esp_ai4i = client.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "ESP32-CNC-01",
                    "source_type": "iot_esp32",
                    "cycle": 1,
                    "sensors": {
                        "air_temp": "298.6",
                        "process_temp": "309.2",
                        "rpm": "1490",
                        "torque": "42.0",
                        "tool_wear": "18",
                    },
                },
            )
            esp_nasa = client.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "ESP32-TURB-01",
                    "source_type": "iot_esp32",
                    "cycle": 1,
                    "sensors": mch1_records[-1]["sensors"],
                },
            )
            if esp_ai4i.status_code != 200 or esp_ai4i.json()["routed_engine"] != "ai4i_fault":
                raise AssertionError(f"ESP32 AI4I routing failed: {esp_ai4i.status_code} {esp_ai4i.text}")
            if esp_nasa.status_code != 200 or esp_nasa.json()["routed_engine"] != "nasa_rul":
                raise AssertionError(f"ESP32 NASA routing failed: {esp_nasa.status_code} {esp_nasa.text}")
            ctx.motor_b_latencies_ms.append(float(esp_ai4i.json()["inference_ms"]))
            ctx.motor_a_latencies_ms.append(float(esp_nasa.json()["inference_ms"]))

            # Negative 422 security checks
            invalid_payloads = [
                {
                    "machine_id": "ESP-BAD-1",
                    "source_type": "iot_esp32",
                    "cycle": 1,
                    "sensors": {"air_temp": 300.0},
                },
                {
                    "machine_id": "ESP-BAD-2",
                    "source_type": "ai4i_fault",
                    "cycle": 1,
                    "sensors": {},
                },
                {
                    "machine_id": "ESP-BAD-3",
                    "source_type": "unknown_source",
                    "cycle": 1,
                    "sensors": {"s2": 642.0},
                },
            ]
            for bad in invalid_payloads:
                bad_resp = client.post("/api/v1/telemetry", json=bad)
                if bad_resp.status_code != 422:
                    raise AssertionError(
                        f"Expected HTTP 422 for invalid payload {bad['machine_id']}, got {bad_resp.status_code}"
                    )

            # Alarms persistence, filtering, pagination & UTC awareness
            alarms_all = client.get("/api/v1/alarms", params={"limit": 50, "offset": 0})
            if alarms_all.status_code != 200:
                raise AssertionError(f"GET /api/v1/alarms failed: {alarms_all.status_code}")
            al_data = alarms_all.json()
            _assert_strict_json(al_data)
            if al_data["total"] < 2:
                raise AssertionError(f"Expected >= 2 persisted alarms (MCH-003 & MCH-006), got {al_data['total']}")
            for item in al_data["items"]:
                _assert_utc_iso_timestamp(item["timestamp"])

            al_mch6 = client.get(
                "/api/v1/alarms",
                params={"machine_id": "MCH-006", "severity": "critical", "limit": 10, "offset": 0},
            )
            if al_mch6.status_code != 200 or al_mch6.json()["total"] != 1:
                raise AssertionError(f"Filtered alarm check failed: {al_mch6.text}")

            recent = client.get("/api/v1/telemetry/recent", params={"machine_id": "MCH-006", "limit": 10})
            if recent.status_code != 200 or recent.json()["count"] != 1:
                raise AssertionError(f"GET /api/v1/telemetry/recent failed: {recent.text}")

            fleet = client.get("/api/v1/fleet")
            if fleet.status_code != 200 or fleet.json()["machine_count"] != 6:
                raise AssertionError(f"Expected 6 active fleet machines, got {fleet.text}")

        return {
            "fleet_machines": 6,
            "alarms_persisted": al_data["total"],
            "mch1_rul": mch1_last["predicted_rul"],
            "mch3_rul": mch3_last["predicted_rul"],
            "mch6_fault_class": mch6_last["fault_class"],
            "invalid_422_rejected": len(invalid_payloads),
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_websocket_live_stream(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 3: WS /ws/live snapshot, ping/pong, and live alarm + telemetry broadcast."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c3_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        _, ai4i_sim = _ensure_profiles(ctx)
        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        mch6_crit = _pick_critical_ai4i_record(ai4i_sim)
        _, db_url = _make_temp_db_url(ctx.temp_dir, "suite3_ws.db")
        app = create_app(
            database_url=db_url,
            project_root=root,
            engine=ctx.shared_engine,
        )

        with TestClient(app) as client:
            if ctx.shared_engine is None:
                ctx.shared_engine = app.state.engine

            with client.websocket_connect("/ws/live") as ws:
                snap = ws.receive_json()
                _assert_strict_json(snap)
                if snap.get("event") != "snapshot":
                    raise AssertionError(f"Expected initial WS snapshot, got: {snap}")
                for key in ("fleet", "recent_alarms", "simulator"):
                    if key not in snap["payload"]:
                        raise AssertionError(f"WS snapshot missing payload key {key!r}")

                ws.send_text("ping")
                pong = ws.receive_json()
                if pong.get("event") != "pong":
                    raise AssertionError(f"Expected WS pong, got: {pong}")

                resp = client.post(
                    "/api/v1/telemetry",
                    json={
                        "machine_id": "MCH-006-WS",
                        "source_type": "ai4i_fault",
                        "cycle": mch6_crit["cycle"],
                        "sensors": mch6_crit["sensors"],
                    },
                )
                if resp.status_code != 200:
                    raise AssertionError(f"Critical WS telemetry POST failed: {resp.status_code}")
                pred = resp.json()
                if not pred["alarm_triggered"] or pred["alarm_id"] is None:
                    raise AssertionError(f"Expected critical alarm trigger, got: {pred}")

                ev_alarm = ws.receive_json()
                ev_update = ws.receive_json()
                _assert_strict_json([ev_alarm, ev_update])

                if ev_alarm.get("event") != "alarm" or ev_alarm["payload"]["machine_id"] != "MCH-006-WS":
                    raise AssertionError(f"Unexpected WS alarm event: {ev_alarm}")
                if (
                    ev_update.get("event") != "telemetry_update"
                    or ev_update["payload"]["machine_id"] != "MCH-006-WS"
                    or ev_update["payload"]["alarm_id"] != ev_alarm["payload"]["id"]
                ):
                    raise AssertionError(f"Unexpected WS telemetry_update event: {ev_update}")

        return {
            "snapshot_keys": ["fleet", "recent_alarms", "simulator"],
            "ping_pong": True,
            "alarm_id": ev_alarm["payload"]["id"],
            "events_received": ["snapshot", "pong", "alarm", "telemetry_update"],
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_whatif_cost_and_metrics(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 4: What-If zero persistence, dynamic cost simulation, and model metrics."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c4_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        nasa_sim, ai4i_sim = _ensure_profiles(ctx)
        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        mch1_rec = _pick_profile(nasa_sim, "MCH-001")["records"][0]
        mch3_rec = _pick_profile(nasa_sim, "MCH-003")["records"][-1]
        mch6_crit = _pick_critical_ai4i_record(ai4i_sim)

        _, db_url = _make_temp_db_url(ctx.temp_dir, "suite4_whatif.db")
        app = create_app(
            database_url=db_url,
            project_root=root,
            engine=ctx.shared_engine,
        )

        with TestClient(app) as client:
            if ctx.shared_engine is None:
                ctx.shared_engine = app.state.engine

            # Seed 1 live record so before/after comparison is non-trivial
            seed = client.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "MCH-001",
                    "source_type": "nasa_rul",
                    "cycle": mch1_rec["cycle"],
                    "sensors": mch1_rec["sensors"],
                },
            )
            if seed.status_code != 200:
                raise AssertionError(f"Seed telemetry failed: {seed.status_code}")

            counts_before = app.state.db.get_counts()
            fleet_before = client.get("/api/v1/fleet").json()["machines"]

            wif_nasa = client.post(
                "/api/v1/what-if",
                json={
                    "source_type": "nasa_rul",
                    "machine_id": "MCH-001",
                    "sensors": mch3_rec["sensors"],
                },
            )
            wif_ai4i = client.post(
                "/api/v1/what-if",
                json={
                    "source_type": "ai4i_fault",
                    "machine_id": "MCH-006",
                    "sensors": mch6_crit["sensors"],
                },
            )
            for label, resp in (("nasa", wif_nasa), ("ai4i", wif_ai4i)):
                if resp.status_code != 200:
                    raise AssertionError(f"What-If ({label}) failed: {resp.status_code} {resp.text}")
                data = resp.json()
                _assert_strict_json(data)
                if data["persisted"] is not False or data["alarm_triggered"] is not False:
                    raise AssertionError(f"What-If ({label}) violated non-persistent flags: {data}")
                if len(data["top_shap"]) != 5 or not data["recipe"]["actions"]:
                    raise AssertionError(f"What-If ({label}) missing top-5 SHAP or recipe.")

            counts_after = app.state.db.get_counts()
            fleet_after = client.get("/api/v1/fleet").json()["machines"]
            if counts_before != counts_after:
                raise AssertionError(f"What-If modified SQLite counts: {counts_before} -> {counts_after}")
            if fleet_before != fleet_after:
                raise AssertionError("What-If modified live /api/v1/fleet snapshot!")

            # Dynamic cost simulation scenarios
            cost_summaries: dict[str, dict[str, float]] = {}
            for key, fn_c, fp_c in (("default_50k_1500", 50000.0, 1500.0), ("high_100k_500", 100000.0, 500.0)):
                cs = client.post("/api/v1/cost-simulation", json={"fn_cost": fn_c, "fp_cost": fp_c})
                if cs.status_code != 200:
                    raise AssertionError(f"Cost simulation ({key}) failed: {cs.status_code} {cs.text}")
                cs_data = cs.json()
                _assert_strict_json(cs_data)
                if len(cs_data["curve"]) != 91:
                    raise AssertionError(f"Expected 91 cost curve points, got {len(cs_data['curve'])}")
                if cs_data["optimal_cost"] > cs_data["baseline_cost"] + 1e-9 or cs_data["savings_amount"] <= 0.0:
                    raise AssertionError(f"Invalid cost savings for {key}: {cs_data}")
                cost_summaries[key] = {
                    "optimal_threshold": float(cs_data["optimal_threshold"]),
                    "savings_amount": float(cs_data["savings_amount"]),
                    "savings_pct": round(float(cs_data["savings_pct"]), 2),
                }

            # Model lab metrics
            mm = client.get("/api/v1/model-metrics")
            if mm.status_code != 200:
                raise AssertionError(f"GET /api/v1/model-metrics failed: {mm.status_code}")
            mm_data = mm.json()
            _assert_strict_json(mm_data)
            expected_sections = {"nasa_rul", "ai4i_fault", "cost_curve", "confusion_matrices"}
            if set(mm_data.keys()) != expected_sections:
                raise AssertionError(f"Unexpected model-metrics keys: {set(mm_data.keys())}")

        return {
            "whatif_db_unchanged": counts_before,
            "cost_default": cost_summaries["default_50k_1500"],
            "cost_high_fn": cost_summaries["high_100k_500"],
            "model_metrics_sections": sorted(expected_sections),
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_simulator_hook_and_disk_persistence(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 5: SimulatorControllerProtocol hook, reset, and disk WAL restart persistence."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c5_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
        else:
            ctx = _ctx

        _, ai4i_sim = _ensure_profiles(ctx)
        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        mch6_crit = _pick_critical_ai4i_record(ai4i_sim)

        # Part A: Simulator hook + reset
        spy = _SpySimulatorController(active_machines=6)
        if not isinstance(spy, SimulatorControllerProtocol):
            raise AssertionError("Test spy does not satisfy SimulatorControllerProtocol.")

        _, hook_db_url = _make_temp_db_url(ctx.temp_dir, "suite5_hook.db")
        app_hook = create_app(
            database_url=hook_db_url,
            project_root=root,
            engine=ctx.shared_engine,
            simulator_controller=spy,
        )
        with TestClient(app_hook) as client:
            if ctx.shared_engine is None:
                ctx.shared_engine = app_hook.state.engine

            st0 = client.get("/api/v1/simulator/status")
            if st0.status_code != 200 or not st0.json()["controller_attached"] or st0.json()["active_machines"] != 6:
                raise AssertionError(f"Unexpected initial simulator status: {st0.text}")

            # Persist 1 critical alarm before reset
            r_crit = client.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "MCH-006",
                    "source_type": "ai4i_fault",
                    "cycle": mch6_crit["cycle"],
                    "sensors": mch6_crit["sensors"],
                },
            )
            if r_crit.status_code != 200:
                raise AssertionError("Failed to seed critical alarm before simulator reset.")

            r_start = client.post("/api/v1/simulator/control", json={"action": "start", "speed": 5})
            r_pause = client.post("/api/v1/simulator/control", json={"action": "pause"})
            r_reset = client.post("/api/v1/simulator/control", json={"action": "reset"})
            if (
                r_start.status_code != 200
                or r_pause.status_code != 200
                or r_reset.status_code != 200
            ):
                raise AssertionError("Simulator control sequence returned non-200 status.")

            if client.get("/api/v1/fleet").json()["machine_count"] != 0:
                raise AssertionError("Fleet was not cleared after simulator reset.")
            if client.get("/api/v1/alarms").json()["total"] != 0:
                raise AssertionError("Alarms were not cleared after simulator reset.")

        expected_events = ["set_speed:5", "start:5", "pause", "reset", "shutdown"]
        if spy.events != expected_events:
            raise AssertionError(f"Simulator hook events {spy.events} != {expected_events}")

        # Part B: Disk SQLite WAL persistence across app restart + Windows cleanup
        restart_dir = Path(tempfile.mkdtemp(prefix="pdm_s2_wal_restart_"))
        restart_db = restart_dir / "restart_wal.db"
        restart_url = f"sqlite:///{restart_db.as_posix()}"
        journal_mode = ""

        if ctx.shared_engine is not None:
            ctx.shared_engine.reset_runtime_state()

        app_run1 = create_app(
            database_url=restart_url,
            project_root=root,
            engine=ctx.shared_engine,
        )
        with TestClient(app_run1) as client1:
            with app_run1.state.db.engine.connect() as conn:
                journal_mode = str(conn.execute(text("PRAGMA journal_mode;")).scalar_one()).lower()
            if journal_mode != "wal":
                raise AssertionError(f"Expected SQLite WAL mode, got {journal_mode!r}")

            r1 = client1.post(
                "/api/v1/telemetry",
                json={
                    "machine_id": "MCH-006-PERSIST",
                    "source_type": "ai4i_fault",
                    "cycle": mch6_crit["cycle"],
                    "sensors": mch6_crit["sensors"],
                },
            )
            if r1.status_code != 200 or not r1.json()["alarm_triggered"]:
                raise AssertionError("Failed to persist critical alarm in WAL restart test.")

        # Reopen fresh app on the exact same disk SQLite WAL file
        app_run2 = create_app(
            database_url=restart_url,
            project_root=root,
            engine=ctx.shared_engine,
        )
        with TestClient(app_run2) as client2:
            al_after = client2.get("/api/v1/alarms", params={"machine_id": "MCH-006-PERSIST"})
            if al_after.status_code != 200 or al_after.json()["total"] != 1:
                raise AssertionError(
                    f"Disk SQLite WAL alarm did not survive restart: {al_after.text}"
                )

        # Verify zero WinError 32 file locks on Windows cleanup
        shutil.rmtree(restart_dir)
        if restart_dir.exists():
            raise AssertionError(f"Failed to clean up temporary WAL directory: {restart_dir}")

        return {
            "hook_events": spy.events,
            "wal_journal_mode": journal_mode,
            "restart_alarms_preserved": 1,
            "windows_cleanup_ok": True,
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


def check_latency_and_stage1_invariance(
    project_root: str | Path = PROJECT_ROOT,
    _ctx: _VerificationContext | None = None,
) -> dict[str, Any]:
    """Suite 6: Motor A/B end-to-end inference latency (<150ms) & Stage 1 SHA-256 invariance."""
    root = Path(project_root).resolve()
    own_tmp: tempfile.TemporaryDirectory[str] | None = None
    try:
        if _ctx is None:
            own_tmp = tempfile.TemporaryDirectory(prefix="pdm_s2_c6_")
            ctx = _VerificationContext(project_root=root, temp_dir=Path(own_tmp.name))
            ctx.initial_hashes = _snapshot_stage1_hashes(root)
        else:
            ctx = _ctx

        # If called standalone without Suite 2 samples, collect 5 Motor A + 5 Motor B timings
        if not ctx.motor_a_latencies_ms or not ctx.motor_b_latencies_ms:
            nasa_sim, ai4i_sim = _ensure_profiles(ctx)
            _, db_url = _make_temp_db_url(ctx.temp_dir, "suite6_latency.db")
            app = create_app(
                database_url=db_url,
                project_root=root,
                engine=ctx.shared_engine,
            )
            with TestClient(app) as client:
                for rec in _pick_profile(nasa_sim, "MCH-001")["records"][:5]:
                    r = client.post(
                        "/api/v1/telemetry",
                        json={
                            "machine_id": "MCH-001",
                            "source_type": "nasa_rul",
                            "cycle": rec["cycle"],
                            "sensors": rec["sensors"],
                        },
                    )
                    if r.status_code != 200:
                        raise AssertionError(f"Motor A latency probe failed: {r.status_code}")
                    ctx.motor_a_latencies_ms.append(float(r.json()["inference_ms"]))
                for rec in _pick_profile(ai4i_sim, "MCH-004")["records"][:5]:
                    r = client.post(
                        "/api/v1/telemetry",
                        json={
                            "machine_id": "MCH-004",
                            "source_type": "ai4i_fault",
                            "cycle": rec["cycle"],
                            "sensors": rec["sensors"],
                        },
                    )
                    if r.status_code != 200:
                        raise AssertionError(f"Motor B latency probe failed: {r.status_code}")
                    ctx.motor_b_latencies_ms.append(float(r.json()["inference_ms"]))

        avg_a = sum(ctx.motor_a_latencies_ms) / len(ctx.motor_a_latencies_ms)
        avg_b = sum(ctx.motor_b_latencies_ms) / len(ctx.motor_b_latencies_ms)
        if avg_a >= 150.0 or avg_b >= 150.0:
            raise AssertionError(
                f"Inference latency exceeded 150ms limit: Motor A={avg_a:.2f}ms, Motor B={avg_b:.2f}ms"
            )

        current_hashes = _snapshot_stage1_hashes(root)
        if not ctx.initial_hashes:
            raise RuntimeError("Missing initial Stage 1 SHA-256 baseline hashes.")
        drifted = [
            rel
            for rel, old_h in ctx.initial_hashes.items()
            if current_hashes.get(rel) != old_h
        ]
        if drifted:
            raise AssertionError(f"Stage 1 artifacts mutated during verification: {drifted}")

        if DEFAULT_DB_PATH.exists():
            raise AssertionError(
                f"Workspace polluted with default DB file: {DEFAULT_DB_PATH}"
            )

        backend_dir = root / "backend"
        stray_dbs = [
            p.name
            for p in backend_dir.iterdir()
            if p.is_file()
            and any(p.name.endswith(ext) for ext in (".db", ".sqlite", ".sqlite3", ".db-wal", ".db-shm"))
        ]
        if stray_dbs:
            raise AssertionError(f"Stray SQLite artifacts detected in backend/: {stray_dbs}")

        return {
            "motor_a_avg_ms": round(avg_a, 3),
            "motor_b_avg_ms": round(avg_b, 3),
            "motor_a_samples": len(ctx.motor_a_latencies_ms),
            "motor_b_samples": len(ctx.motor_b_latencies_ms),
            "stage1_sha256_verified": len(current_hashes),
            "default_db_exists": False,
        }
    finally:
        if own_tmp is not None:
            own_tmp.cleanup()


# =============================================================================
# Runner & CLI
# =============================================================================


def run_all_checks(project_root: str | Path = PROJECT_ROOT) -> dict[str, Any]:
    """Execute all 6 Stage 2 verification suites and return a strict-JSON report."""
    root = Path(project_root).resolve()
    t_total = time.perf_counter()

    suites = (
        ("check_health_cors_and_startup", check_health_cors_and_startup),
        ("check_telemetry_esp32_and_alarms", check_telemetry_esp32_and_alarms),
        ("check_websocket_live_stream", check_websocket_live_stream),
        ("check_whatif_cost_and_metrics", check_whatif_cost_and_metrics),
        ("check_simulator_hook_and_disk_persistence", check_simulator_hook_and_disk_persistence),
        ("check_latency_and_stage1_invariance", check_latency_and_stage1_invariance),
    )

    results: list[dict[str, Any]] = []
    passed_count = 0

    with tempfile.TemporaryDirectory(prefix="pdm_verify_stage2_") as tmp_name:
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
    if name == "check_health_cors_and_startup":
        return (
            f"artifacts={d['stage1_artifacts_hashed']}, nasa={d['nasa_model']}, "
            f"ai4i={d['ai4i_binary_model']}/{d['ai4i_multiclass_model']}, cors={d['cors_origin']}"
        )
    if name == "check_telemetry_esp32_and_alarms":
        return (
            f"fleet={d['fleet_machines']}, alarms={d['alarms_persisted']}, "
            f"RUL(MCH-001={d['mch1_rul']:.2f}, MCH-003={d['mch3_rul']:.2f}), "
            f"MCH-006={d['mch6_fault_class']}, 422_rejected={d['invalid_422_rejected']}"
        )
    if name == "check_websocket_live_stream":
        return f"events={d['events_received']}, alarm_id={d['alarm_id']}"
    if name == "check_whatif_cost_and_metrics":
        c1 = d["cost_default"]
        c2 = d["cost_high_fn"]
        return (
            f"whatif_db={d['whatif_db_unchanged']}, "
            f"cost(50k/1.5k opt={c1['optimal_threshold']} sav={c1['savings_pct']}%), "
            f"cost(100k/500 opt={c2['optimal_threshold']} sav={c2['savings_pct']}%)"
        )
    if name == "check_simulator_hook_and_disk_persistence":
        return (
            f"hook={d['hook_events']}, wal={d['wal_journal_mode']}, "
            f"restart_alarms={d['restart_alarms_preserved']}, cleanup={d['windows_cleanup_ok']}"
        )
    if name == "check_latency_and_stage1_invariance":
        return (
            f"MotorA_avg={d['motor_a_avg_ms']}ms (<150ms), "
            f"MotorB_avg={d['motor_b_avg_ms']}ms (<150ms), "
            f"stage1_sha256={d['stage1_sha256_verified']}/16 unchanged"
        )
    return json.dumps(d, allow_nan=False)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="End-to-end Stage 2 Backend, WebSocket, SQLite WAL, and ESP32 contract verifier."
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
        help="Repository root path containing ml/, data/, and backend/.",
    )
    args = parser.parse_args(argv)

    report = run_all_checks(project_root=Path(args.project_root))

    if args.json_output:
        sys.stdout.write(json.dumps(report, allow_nan=False, ensure_ascii=False) + "\n")
    else:
        print("=== Stage 2 End-to-End Backend, WebSocket, SQLite & ESP32 Verification ===")
        for chk in report["checks"]:
            tag = "[PASS]" if chk["passed"] else "[FAIL]"
            print(f"{tag} {chk['name']} ({chk['elapsed_ms']}ms): {_format_check_summary(chk)}")
        status = "PASSED" if report["passed"] else "FAILED"
        print(
            f"STAGE 2 VERIFICATION: {status} "
            f"({report['checks_passed']}/{report['checks_total']}) [{report['elapsed_ms']}ms]"
        )

    return 0 if report["passed"] else 1


__all__ = [
    "PROJECT_ROOT",
    "STAGE1_ARTIFACT_REL_PATHS",
    "check_health_cors_and_startup",
    "check_latency_and_stage1_invariance",
    "check_simulator_hook_and_disk_persistence",
    "check_telemetry_esp32_and_alarms",
    "check_websocket_live_stream",
    "check_whatif_cost_and_metrics",
    "main",
    "run_all_checks",
]


if __name__ == "__main__":
    raise SystemExit(main())
