"""Modular asynchronous 6-machine fleet replay simulator and standalone HTTP CLI.

Streams real, unseen test telemetry from Stage 1 profiles:
  - data/processed/nasa_sim_profiles.json (MCH-001..MCH-003, nasa_rul)
  - data/processed/ai4i_sim_profiles.json (MCH-004..MCH-006, ai4i_fault)

Supports two runtime modes with zero synthetic/mock data:
  1. Integrated mode: `FleetReplaySimulator` implements the exact structural
     interface of `backend.main.SimulatorControllerProtocol` without importing
     `backend.main` (preventing circular imports).
  2. Standalone CLI mode: `run_cli_stream` / `python -m simulator.replay_stream`
     streams telemetry over HTTP (`POST /api/v1/telemetry`) using `httpx.AsyncClient`
     in either `native` or hardware-agnostic `iot_esp32` source mode.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import math
import sys
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, cast

import httpx

from backend.schemas import SimulatorSpeed, SimulatorState, TelemetryIn

logger = logging.getLogger(__name__)

# =============================================================================
# Constants & Read-Only Profile Data Model
# =============================================================================

DEFAULT_PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent

EXPECTED_MACHINE_IDS: tuple[str, ...] = (
    "MCH-001",
    "MCH-002",
    "MCH-003",
    "MCH-004",
    "MCH-005",
    "MCH-006",
)

SPEED_INTERVAL_SECONDS: dict[SimulatorSpeed, float] = {
    1: 1.0,
    5: 0.2,
    10: 0.1,
}

_VALID_SOURCE_MODES: frozenset[str] = frozenset({"native", "iot_esp32"})
_VALID_PROFILE_SOURCE_TYPES: frozenset[str] = frozenset({"nasa_rul", "ai4i_fault"})
_PROFILE_RELATIVE_PATHS: tuple[Path, ...] = (
    Path("data") / "processed" / "nasa_sim_profiles.json",
    Path("data") / "processed" / "ai4i_sim_profiles.json",
)


@dataclass(frozen=True)
class MachineProfile:
    """Immutable telemetry replay profile loaded from Stage 1 processed JSON."""

    machine_id: str
    display_name: str
    source_type: Literal["nasa_rul", "ai4i_fault"]
    profile_type: str
    total_cycles: int
    records: tuple[dict[str, Any], ...]


def _validate_speed(speed: Any) -> SimulatorSpeed:
    if isinstance(speed, bool) or not isinstance(speed, int) or speed not in SPEED_INTERVAL_SECONDS:
        raise ValueError(
            f"Unsupported simulator speed {speed!r}. Allowed values: {tuple(SPEED_INTERVAL_SECONDS.keys())}."
        )
    return cast(SimulatorSpeed, speed)


def _validate_positive_interval(value: Any, name: str = "base_interval_sec") -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be a positive finite number, got {value!r}.")
    interval = float(value)
    if not math.isfinite(interval) or interval <= 0.0:
        raise ValueError(f"{name} must be a positive finite number, got {value!r}.")
    return interval


def _validate_source_mode(source_mode: Any) -> Literal["native", "iot_esp32"]:
    if not isinstance(source_mode, str) or source_mode not in _VALID_SOURCE_MODES:
        raise ValueError(
            f"Unsupported source_mode {source_mode!r}. Allowed values: 'native', 'iot_esp32'."
        )
    return cast(Literal["native", "iot_esp32"], source_mode)


def _parse_profile_record(
    raw_record: Any,
    machine_id: str,
    index: int,
) -> dict[str, Any]:
    if not isinstance(raw_record, dict):
        raise ValueError(
            f"Profile '{machine_id}' record at index {index} must be a JSON object."
        )
    if "cycle" not in raw_record or "sensors" not in raw_record:
        raise ValueError(
            f"Profile '{machine_id}' record at index {index} is missing 'cycle' or 'sensors'."
        )
    raw_cycle = raw_record["cycle"]
    if isinstance(raw_cycle, bool) or not isinstance(raw_cycle, int) or raw_cycle < 0:
        raise ValueError(
            f"Profile '{machine_id}' record at index {index} has invalid cycle: {raw_cycle!r}."
        )
    raw_sensors = raw_record["sensors"]
    if not isinstance(raw_sensors, dict) or not raw_sensors:
        raise ValueError(
            f"Profile '{machine_id}' record at index {index} has empty or invalid sensors."
        )

    cleaned = dict(raw_record)
    cleaned["cycle"] = int(raw_cycle)
    cleaned["sensors"] = dict(raw_sensors)
    return cleaned


def load_fleet_profiles(
    project_root: str | Path | None = None,
    machine_filter: Sequence[str] | None = None,
) -> list[MachineProfile]:
    """Load the 6 unseen Stage 1 test machine profiles in read-only mode.

    Args:
        project_root: Project root containing ``data/processed/*.json``.
            Defaults to repository root.
        machine_filter: Optional sequence of machine IDs to select. Raises
            ``ValueError`` if empty or if any ID is unknown.

    Returns:
        Deterministic list of ``MachineProfile`` instances ordered as
        ``MCH-001``..``MCH-006``.
    """
    root = Path(project_root) if project_root is not None else DEFAULT_PROJECT_ROOT
    loaded_by_id: dict[str, MachineProfile] = {}

    for rel_path in _PROFILE_RELATIVE_PATHS:
        file_path = root / rel_path
        if not file_path.is_file():
            raise FileNotFoundError(
                f"Required simulator profile file not found: {file_path}"
            )

        with file_path.open("r", encoding="utf-8") as fh:
            try:
                raw_doc = json.load(fh)
            except json.JSONDecodeError as exc:
                raise ValueError(
                    f"Malformed JSON in simulator profile file {file_path}: {exc}"
                ) from exc

        if not isinstance(raw_doc, dict) or not isinstance(raw_doc.get("profiles"), list):
            raise ValueError(
                f"Simulator profile file {file_path} must contain a 'profiles' list."
            )

        raw_profiles = raw_doc["profiles"]
        if not raw_profiles:
            raise ValueError(f"Simulator profile file {file_path} has an empty 'profiles' list.")

        for entry in raw_profiles:
            if not isinstance(entry, dict):
                raise ValueError(f"Invalid profile entry in {file_path}: expected JSON object.")

            machine_id = entry.get("machine_id")
            if not isinstance(machine_id, str) or not machine_id.strip():
                raise ValueError(f"Profile entry in {file_path} is missing a valid 'machine_id'.")
            machine_id = machine_id.strip()

            if machine_id in loaded_by_id:
                raise ValueError(f"Duplicate machine_id '{machine_id}' across profile files.")

            source_type = entry.get("source_type")
            if not isinstance(source_type, str) or source_type not in _VALID_PROFILE_SOURCE_TYPES:
                raise ValueError(
                    f"Profile '{machine_id}' has unsupported source_type: {source_type!r}."
                )

            display_name = entry.get("display_name")
            if not isinstance(display_name, str) or not display_name.strip():
                raise ValueError(f"Profile '{machine_id}' is missing a valid 'display_name'.")

            profile_type = entry.get("profile_type")
            if not isinstance(profile_type, str) or not profile_type.strip():
                raise ValueError(f"Profile '{machine_id}' is missing a valid 'profile_type'.")

            raw_records = entry.get("records")
            if not isinstance(raw_records, list) or not raw_records:
                raise ValueError(f"Profile '{machine_id}' has empty or missing 'records'.")

            parsed_records = tuple(
                _parse_profile_record(rec, machine_id=machine_id, index=idx)
                for idx, rec in enumerate(raw_records)
            )
            raw_total = entry.get("total_cycles", len(parsed_records))
            if isinstance(raw_total, bool) or not isinstance(raw_total, int) or raw_total <= 0:
                raise ValueError(
                    f"Profile '{machine_id}' has invalid total_cycles: {raw_total!r}."
                )
            if raw_total != len(parsed_records):
                raise ValueError(
                    f"Profile '{machine_id}' total_cycles ({raw_total}) != len(records) ({len(parsed_records)})."
                )

            loaded_by_id[machine_id] = MachineProfile(
                machine_id=machine_id,
                display_name=display_name.strip(),
                source_type=cast(Literal["nasa_rul", "ai4i_fault"], source_type),
                profile_type=profile_type.strip(),
                total_cycles=len(parsed_records),
                records=parsed_records,
            )

    missing_expected = [mid for mid in EXPECTED_MACHINE_IDS if mid not in loaded_by_id]
    if missing_expected:
        raise ValueError(
            f"Missing required simulator machine profiles: {missing_expected}."
        )

    ordered_ids: list[str] = list(EXPECTED_MACHINE_IDS)
    extra_ids = sorted(mid for mid in loaded_by_id if mid not in EXPECTED_MACHINE_IDS)
    ordered_ids.extend(extra_ids)

    if machine_filter is not None:
        if isinstance(machine_filter, str):
            raise ValueError("machine_filter must be a sequence of machine IDs, not a bare string.")
        selected_set: set[str] = set()
        for raw_id in machine_filter:
            if not isinstance(raw_id, str) or not raw_id.strip():
                raise ValueError(f"Invalid machine ID in machine_filter: {raw_id!r}.")
            mid = raw_id.strip()
            if mid not in loaded_by_id:
                raise ValueError(
                    f"Unknown machine_id '{mid}' in machine_filter. Available: {ordered_ids}."
                )
            selected_set.add(mid)
        if not selected_set:
            raise ValueError("machine_filter cannot be empty.")
        ordered_ids = [mid for mid in ordered_ids if mid in selected_set]

    return [loaded_by_id[mid] for mid in ordered_ids]


# =============================================================================
# Integrated Async Fleet Replay Simulator (SimulatorControllerProtocol)
# =============================================================================


class FleetReplaySimulator:
    """Asynchronous 6-machine telemetry replay engine.

    Structurally satisfies ``backend.main.SimulatorControllerProtocol`` without
    importing ``backend.main`` (zero circular-import risk, zero import/init
    background tasks).
    """

    def __init__(
        self,
        ingest_fn: Callable[[TelemetryIn], Awaitable[Any]],
        project_root: str | Path | None = None,
        *,
        base_interval_sec: float = 1.0,
        loop: bool = True,
        source_mode: Literal["native", "iot_esp32"] = "native",
        machine_filter: Sequence[str] | None = None,
    ) -> None:
        if not callable(ingest_fn):
            raise TypeError("ingest_fn must be an async callable accepting TelemetryIn.")

        self._ingest_fn: Callable[[TelemetryIn], Awaitable[Any]] = ingest_fn
        self.project_root: Path = (
            Path(project_root) if project_root is not None else DEFAULT_PROJECT_ROOT
        )
        self.base_interval_sec: float = _validate_positive_interval(
            base_interval_sec,
            name="base_interval_sec",
        )
        self.loop: bool = bool(loop)
        self.source_mode: Literal["native", "iot_esp32"] = _validate_source_mode(source_mode)

        profiles = load_fleet_profiles(
            project_root=self.project_root,
            machine_filter=machine_filter,
        )
        self._profiles: tuple[MachineProfile, ...] = tuple(profiles)

        self._state: SimulatorState = "idle"
        self._speed: SimulatorSpeed = 1
        self._cursors: dict[str, int] = {p.machine_id: 0 for p in self._profiles}
        self._exhausted: set[str] = set()
        self._wrap_counts: dict[str, int] = {p.machine_id: 0 for p in self._profiles}
        self._ticks_emitted: int = 0
        self._packets_emitted: int = 0
        self._error_count: int = 0

        self._task: asyncio.Task[None] | None = None
        self._lock: asyncio.Lock = asyncio.Lock()
        self._step_lock: asyncio.Lock = asyncio.Lock()
        self._run_event: asyncio.Event = asyncio.Event()
        self._wakeup_event: asyncio.Event = asyncio.Event()

    # -------------------------------------------------------------------------
    # Read-Only Properties & Metrics
    # -------------------------------------------------------------------------

    @property
    def state(self) -> SimulatorState:
        return self._state

    @property
    def speed(self) -> SimulatorSpeed:
        return self._speed

    @property
    def profiles(self) -> tuple[MachineProfile, ...]:
        return self._profiles

    @property
    def current_interval_sec(self) -> float:
        return SPEED_INTERVAL_SECONDS[self._speed] * self.base_interval_sec

    @property
    def is_exhausted(self) -> bool:
        return len(self._exhausted) >= len(self._profiles)

    @property
    def ticks_emitted(self) -> int:
        return self._ticks_emitted

    @property
    def packets_emitted(self) -> int:
        return self._packets_emitted

    @property
    def error_count(self) -> int:
        return self._error_count

    @property
    def cursors(self) -> dict[str, int]:
        return dict(self._cursors)

    @property
    def wrap_counts(self) -> dict[str, int]:
        return dict(self._wrap_counts)

    def get_active_machine_count(self) -> int:
        """Return number of loaded fleet machine profiles (6 by default)."""
        return len(self._profiles)

    def get_metrics(self) -> dict[str, Any]:
        """Return JSON-serializable runtime metrics snapshot."""
        return {
            "state": self._state,
            "speed": self._speed,
            "active_machines": len(self._profiles),
            "ticks_emitted": self._ticks_emitted,
            "packets_emitted": self._packets_emitted,
            "error_count": self._error_count,
            "cursors": dict(self._cursors),
            "wrap_counts": dict(self._wrap_counts),
            "task_running": bool(self._task is not None and not self._task.done()),
        }

    # -------------------------------------------------------------------------
    # SimulatorControllerProtocol Lifecycle Methods
    # -------------------------------------------------------------------------

    async def start(self, speed: SimulatorSpeed = 1) -> None:
        """Start or resume background replay at the requested speed without duplicate tasks."""
        validated_speed = _validate_speed(speed)
        async with self._lock:
            self._speed = validated_speed
            if not self.loop and self.is_exhausted:
                self._state = "idle"
                self._run_event.clear()
                return

            self._state = "running"
            self._run_event.set()
            self._wakeup_event.set()

            if self._task is None or self._task.done():
                self._task = asyncio.create_task(
                    self._run_loop(),
                    name="fleet-replay-simulator",
                )

    async def pause(self) -> None:
        """Pause replay immediately while preserving per-machine cursors."""
        async with self._lock:
            self._run_event.clear()
            self._wakeup_event.set()
            self._state = "paused"
            if self._task is not None and asyncio.current_task() is not self._task:
                async with self._step_lock:
                    pass

    async def reset(self) -> None:
        """Stop replay task cleanly and reset all cursors and counters to zero."""
        async with self._lock:
            self._run_event.clear()
            self._wakeup_event.set()
            await self._cancel_task_unlocked()

            self._state = "idle"
            self._cursors = {p.machine_id: 0 for p in self._profiles}
            self._exhausted.clear()
            self._wrap_counts = {p.machine_id: 0 for p in self._profiles}
            self._ticks_emitted = 0
            self._packets_emitted = 0
            self._error_count = 0

    async def set_speed(self, speed: SimulatorSpeed) -> None:
        """Update playback speed (1x / 5x / 10x) and wake active sleep immediately."""
        validated_speed = _validate_speed(speed)
        async with self._lock:
            self._speed = validated_speed
            self._wakeup_event.set()

    async def shutdown(self) -> None:
        """Idempotently cancel and await the background task with zero task leaks."""
        async with self._lock:
            self._run_event.clear()
            self._wakeup_event.set()
            await self._cancel_task_unlocked()
            self._state = "idle"

    async def _cancel_task_unlocked(self) -> None:
        task = self._task
        self._task = None
        if task is None:
            return
        if task is asyncio.current_task():
            return
        if not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        else:
            try:
                task.result()
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

    # -------------------------------------------------------------------------
    # Tick Emission & Background Loop
    # -------------------------------------------------------------------------

    async def step_once(self) -> int:
        """Emit one synchronous fleet tick across all active machines."""
        async with self._step_lock:
            return await self._step_once_unlocked()

    async def _step_once_unlocked(self) -> int:
        if not self.loop and self.is_exhausted:
            return 0

        emitted_in_tick = 0
        processed_in_tick = 0

        for profile in self._profiles:
            machine_id = profile.machine_id
            if not self.loop and machine_id in self._exhausted:
                continue

            cursor = self._cursors[machine_id]
            record = profile.records[cursor]

            effective_source_type: Literal["nasa_rul", "ai4i_fault", "iot_esp32"] = (
                "iot_esp32" if self.source_mode == "iot_esp32" else profile.source_type
            )
            payload = TelemetryIn(
                machine_id=machine_id,
                source_type=effective_source_type,
                timestamp=datetime.now(timezone.utc),
                cycle=int(record["cycle"]),
                sensors=dict(record["sensors"]),
            )

            next_cursor = cursor + 1
            if next_cursor >= len(profile.records):
                if self.loop:
                    self._cursors[machine_id] = 0
                    self._wrap_counts[machine_id] += 1
                else:
                    self._cursors[machine_id] = len(profile.records)
                    self._exhausted.add(machine_id)
            else:
                self._cursors[machine_id] = next_cursor

            processed_in_tick += 1

            try:
                await self._ingest_fn(payload)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self._error_count += 1
                logger.warning(
                    "Simulator ingest error for %s (cycle=%d): %s",
                    machine_id,
                    payload.cycle,
                    exc,
                )
            else:
                emitted_in_tick += 1
                self._packets_emitted += 1

        if processed_in_tick > 0:
            self._ticks_emitted += 1

        return emitted_in_tick

    async def _run_loop(self) -> None:
        try:
            while True:
                await self._run_event.wait()
                if not self._run_event.is_set():
                    continue

                tick_start = time.monotonic()
                async with self._step_lock:
                    if not self._run_event.is_set():
                        continue
                    await self._step_once_unlocked()

                if not self.loop and self.is_exhausted:
                    self._run_event.clear()
                    self._state = "idle"
                    return

                while self._run_event.is_set():
                    target_interval = self.current_interval_sec
                    remaining = target_interval - (time.monotonic() - tick_start)
                    if remaining <= 0.0:
                        break

                    self._wakeup_event.clear()
                    if not self._run_event.is_set():
                        break

                    try:
                        await asyncio.wait_for(
                            self._wakeup_event.wait(),
                            timeout=remaining,
                        )
                    except asyncio.TimeoutError:
                        break
        except asyncio.CancelledError:
            raise


# =============================================================================
# Standalone External HTTP / CLI Streaming Mode
# =============================================================================


async def run_cli_stream(
    base_url: str = "http://127.0.0.1:8000",
    speed: SimulatorSpeed = 1,
    max_ticks: int = 0,
    source_mode: Literal["native", "iot_esp32"] = "native",
    loop: bool = True,
    machine_filter: Sequence[str] | None = None,
    project_root: str | Path | None = None,
    base_interval_sec: float = 1.0,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Stream fleet telemetry to ``POST /api/v1/telemetry`` over HTTP.

    Args:
        base_url: Target FastAPI server base URL (ignored if ``http_client`` is supplied).
        speed: Playback speed multiplier (``1``, ``5``, or ``10``).
        max_ticks: ``0`` for continuous streaming; ``> 0`` to stop after exact tick count.
        source_mode: ``"native"`` (profile source_type) or ``"iot_esp32"``.
        loop: Whether each machine wraps around to cycle 1 upon reaching profile end.
        machine_filter: Optional subset of machine IDs to stream.
        project_root: Optional project root containing ``data/processed/*.json``.
        base_interval_sec: Base 1x tick interval in seconds (must be > 0).
        http_client: Optional externally managed ``httpx.AsyncClient`` (e.g., for
            ``httpx.ASGITransport`` in-process integration testing).

    Returns:
        Summary dictionary with tick/packet/HTTP counts, wrap counts, and latency.
    """
    validated_speed = _validate_speed(speed)
    validated_interval = _validate_positive_interval(
        base_interval_sec,
        name="base_interval_sec",
    )
    validated_source_mode = _validate_source_mode(source_mode)
    if isinstance(max_ticks, bool) or not isinstance(max_ticks, int) or max_ticks < 0:
        raise ValueError(f"max_ticks must be an integer >= 0, got {max_ticks!r}.")

    http_ok = 0
    http_errors = 0
    request_durations_ms: list[float] = []

    async def _run_with_client(client: httpx.AsyncClient) -> dict[str, Any]:
        nonlocal http_ok, http_errors

        async def _post_telemetry(payload: TelemetryIn) -> None:
            nonlocal http_ok, http_errors
            t0 = time.perf_counter()
            try:
                response = await client.post(
                    "/api/v1/telemetry",
                    json=payload.model_dump(mode="json"),
                )
            except asyncio.CancelledError:
                raise
            except httpx.HTTPError as exc:
                http_errors += 1
                raise RuntimeError(f"HTTP transport error: {exc}") from exc
            finally:
                request_durations_ms.append((time.perf_counter() - t0) * 1000.0)

            if 200 <= response.status_code < 300:
                http_ok += 1
            else:
                http_errors += 1
                detail = response.text[:200] if response.text else ""
                raise RuntimeError(
                    f"HTTP {response.status_code} from /api/v1/telemetry: {detail}"
                )

        simulator = FleetReplaySimulator(
            ingest_fn=_post_telemetry,
            project_root=project_root,
            base_interval_sec=validated_interval,
            loop=loop,
            source_mode=validated_source_mode,
            machine_filter=machine_filter,
        )
        await simulator.set_speed(validated_speed)

        ticks_completed = 0
        try:
            while max_ticks == 0 or ticks_completed < max_ticks:
                if not loop and simulator.is_exhausted:
                    break

                tick_start = time.monotonic()
                await simulator.step_once()
                ticks_completed += 1

                if max_ticks > 0 and ticks_completed >= max_ticks:
                    break
                if not loop and simulator.is_exhausted:
                    break

                remaining = simulator.current_interval_sec - (time.monotonic() - tick_start)
                if remaining > 0.0:
                    await asyncio.sleep(remaining)
        finally:
            await simulator.shutdown()

        avg_request_ms = (
            round(sum(request_durations_ms) / len(request_durations_ms), 3)
            if request_durations_ms
            else 0.0
        )
        return {
            "ticks_emitted": simulator.ticks_emitted,
            "packets_emitted": simulator.packets_emitted,
            "http_ok": http_ok,
            "http_errors": http_errors,
            "wrap_counts": dict(simulator.wrap_counts),
            "source_mode": validated_source_mode,
            "speed": validated_speed,
            "avg_request_ms": avg_request_ms,
        }

    if http_client is not None:
        return await _run_with_client(http_client)

    async with httpx.AsyncClient(base_url=base_url.rstrip("/"), timeout=10.0) as owned_client:
        return await _run_with_client(owned_client)


def build_arg_parser() -> argparse.ArgumentParser:
    """Create the CLI argument parser for standalone replay streaming."""
    parser = argparse.ArgumentParser(
        prog="python -m simulator.replay_stream",
        description=(
            "Stream real unseen Stage 1 test telemetry (MCH-001..MCH-006) "
            "to POST /api/v1/telemetry."
        ),
    )
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:8000",
        help="Target FastAPI backend base URL (default: http://127.0.0.1:8000).",
    )
    parser.add_argument(
        "--speed",
        type=int,
        choices=[1, 5, 10],
        default=1,
        help="Playback speed multiplier: 1x, 5x, or 10x (default: 1).",
    )
    parser.add_argument(
        "--max-ticks",
        type=int,
        default=0,
        help="Maximum ticks to emit before exiting; 0 means run continuously (default: 0).",
    )
    parser.add_argument(
        "--source-mode",
        choices=["native", "iot_esp32"],
        default="native",
        help="Telemetry source_type mode: native or iot_esp32 (default: native).",
    )
    parser.add_argument(
        "--machines",
        default=None,
        help="Optional comma-separated subset of machine IDs (e.g. MCH-001,MCH-004).",
    )
    parser.add_argument(
        "--no-loop",
        action="store_true",
        help="Disable profile wrap-around and stop once all selected profiles finish.",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=1.0,
        help="Base 1x tick interval in seconds; must be > 0 (default: 1.0).",
    )
    return parser


def _parse_machines_arg(raw_machines: str | None) -> list[str] | None:
    if raw_machines is None:
        return None
    parts = [item.strip() for item in raw_machines.split(",") if item.strip()]
    if not parts:
        raise ValueError("--machines must include at least one machine ID.")
    return parts


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint for standalone live fleet telemetry streaming."""
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        _validate_positive_interval(args.interval, name="--interval")
        if args.max_ticks < 0:
            raise ValueError("--max-ticks must be >= 0.")
        machine_filter = _parse_machines_arg(args.machines)
    except ValueError as exc:
        parser.error(str(exc))

    try:
        summary = asyncio.run(
            run_cli_stream(
                base_url=args.base_url,
                speed=cast(SimulatorSpeed, args.speed),
                max_ticks=args.max_ticks,
                source_mode=cast(Literal["native", "iot_esp32"], args.source_mode),
                loop=not args.no_loop,
                machine_filter=machine_filter,
                base_interval_sec=args.interval,
            )
        )
    except (KeyboardInterrupt, asyncio.CancelledError):
        print(
            json.dumps(
                {
                    "status": "stopped_by_user",
                    "base_url": args.base_url,
                    "speed": args.speed,
                    "source_mode": args.source_mode,
                },
                ensure_ascii=False,
            )
        )
        return 0
    except (FileNotFoundError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
