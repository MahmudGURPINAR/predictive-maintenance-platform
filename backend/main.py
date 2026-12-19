"""FastAPI REST API, live WebSocket broadcast hub, and simulator control hook.

Combines backend.schemas, backend.database, and backend.engine into a
lifespan-managed FastAPI application with zero import-time side effects
(neither disk SQLite files nor ML models are initialized on module import).
"""

from __future__ import annotations

import asyncio
import os
import threading
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from fastapi import (
    FastAPI,
    HTTPException,
    Query,
    Request,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware

from backend.database import DatabaseManager
from backend.engine import PredictiveMaintenanceEngine
from backend.schemas import (
    AlarmSeverity,
    AlarmsResponse,
    CostSimulationRequest,
    CostSimulationResponse,
    FleetSnapshotResponse,
    HealthCheckResponse,
    PredictionResult,
    SimulatorControlRequest,
    SimulatorSpeed,
    SimulatorState,
    SimulatorStatusResponse,
    TelemetryIn,
    WSLiveMessage,
    WhatIfRequest,
    WhatIfResponse,
)

DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
)


def _resolve_cors_origins() -> list[str]:
    origins: list[str] = list(DEFAULT_CORS_ORIGINS)
    extra_raw = os.getenv("CORS_ORIGINS", "")
    for item in extra_raw.split(","):
        cleaned = item.strip()
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins


# =============================================================================
# WebSocket Live Connection Manager
# =============================================================================


class ConnectionManager:
    """Thread/task-safe manager for live SCADA WebSocket subscribers."""

    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    @property
    def active_count(self) -> int:
        return len(self._connections)

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections.add(websocket)

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections.discard(websocket)

    async def broadcast(self, message: WSLiveMessage) -> None:
        await self.broadcast_raw(message.model_dump(mode="json"))

    async def broadcast_raw(self, payload: dict[str, Any]) -> None:
        async with self._lock:
            targets = list(self._connections)

        if not targets:
            return

        dead: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)

        if dead:
            async with self._lock:
                for ws in dead:
                    self._connections.discard(ws)

    async def close_all(self) -> None:
        async with self._lock:
            targets = list(self._connections)
            self._connections.clear()

        for ws in targets:
            try:
                await ws.close(code=1001)
            except Exception:
                pass


# =============================================================================
# Modular Simulator Control Hook (Stage 3 Contract)
# =============================================================================


@runtime_checkable
class SimulatorControllerProtocol(Protocol):
    """Protocol implemented by Stage 3 simulator/replay_stream.py controller."""

    async def start(self, speed: SimulatorSpeed) -> None: ...

    async def pause(self) -> None: ...

    async def reset(self) -> None: ...

    async def set_speed(self, speed: SimulatorSpeed) -> None: ...

    def get_active_machine_count(self) -> int: ...

    async def shutdown(self) -> None: ...


class SimulatorHookManager:
    """Manages simulator runtime state and optional Stage 3 controller hook."""

    def __init__(
        self,
        controller: SimulatorControllerProtocol | None = None,
    ) -> None:
        self._controller: SimulatorControllerProtocol | None = controller
        self.state: SimulatorState = "idle"
        self.speed: SimulatorSpeed = 1
        self._lock = asyncio.Lock()

    @property
    def controller_attached(self) -> bool:
        return self._controller is not None

    def attach_controller(self, controller: SimulatorControllerProtocol) -> None:
        self._controller = controller

    def get_status(
        self,
        fleet_machine_count: int = 0,
        message: str | None = None,
    ) -> SimulatorStatusResponse:
        active_machines = (
            max(0, int(self._controller.get_active_machine_count()))
            if self._controller is not None
            else max(0, int(fleet_machine_count))
        )
        if message is not None:
            status_message = message
        elif self.controller_attached:
            status_message = (
                f"Simülatör durumu: {self.state} ({self.speed}x, denetleyici bağlı)."
            )
        else:
            status_message = (
                f"Simülatör durumu: {self.state} ({self.speed}x, harici akış/kanca hazır)."
            )

        return SimulatorStatusResponse(
            state=self.state,
            speed=self.speed,
            controller_attached=self.controller_attached,
            active_machines=active_machines,
            message=status_message,
        )

    async def handle_control(
        self,
        request: SimulatorControlRequest,
        on_reset: Callable[[], Awaitable[None]] | None = None,
        fleet_machine_count: int = 0,
    ) -> SimulatorStatusResponse:
        async with self._lock:
            if request.speed is not None:
                self.speed = request.speed
                if self._controller is not None:
                    await self._controller.set_speed(self.speed)

            if request.action == "start":
                self.state = "running"
                if self._controller is not None:
                    await self._controller.start(self.speed)
                msg = f"Simülatör {self.speed}x hızında başlatıldı."
                effective_fleet_count = fleet_machine_count
            elif request.action == "pause":
                self.state = "paused"
                if self._controller is not None:
                    await self._controller.pause()
                msg = "Simülatör duraklatıldı."
                effective_fleet_count = fleet_machine_count
            elif request.action == "reset":
                self.state = "idle"
                if self._controller is not None:
                    await self._controller.reset()
                if on_reset is not None:
                    await on_reset()
                msg = "Simülatör, canlı filo tamponları ve veritabanı kayıtları sıfırlandı."
                effective_fleet_count = 0
            else:
                raise ValueError(f"Unsupported simulator action: {request.action!r}")

            return self.get_status(
                fleet_machine_count=effective_fleet_count,
                message=msg,
            )

    async def shutdown(self) -> None:
        async with self._lock:
            if self._controller is not None:
                await self._controller.shutdown()
            self.state = "idle"


# =============================================================================
# FastAPI Application Factory & Lifespan
# =============================================================================


def create_app(
    database_url: str | None = None,
    project_root: str | Path | None = None,
    engine: PredictiveMaintenanceEngine | None = None,
    simulator_controller: SimulatorControllerProtocol | None = None,
    attach_default_simulator: bool = True,
) -> FastAPI:
    """Create the FastAPI application without triggering import-time side effects."""

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        db_manager = DatabaseManager(database_url=database_url)
        ws_manager = ConnectionManager()
        stale_epoch_sentinel = object()
        epoch_lock = threading.Lock()
        runtime_state: dict[str, Any] = {"epoch": 0, "closing": False}
        in_flight_futs: set[asyncio.Future[Any]] = set()
        sim_hook: SimulatorHookManager | None = None

        def _is_epoch_active(expected_epoch: int) -> bool:
            with epoch_lock:
                return (
                    not runtime_state["closing"]
                    and runtime_state["epoch"] == expected_epoch
                )

        async def _run_tracked_thread(
            fn: Callable[..., Any],
            *args: Any,
            expected_epoch: int | None = None,
            **kwargs: Any,
        ) -> Any:
            loop = asyncio.get_running_loop()

            def _guarded() -> Any:
                if expected_epoch is not None and not _is_epoch_active(expected_epoch):
                    return stale_epoch_sentinel
                return fn(*args, **kwargs)

            exec_fut = loop.run_in_executor(None, _guarded)
            in_flight_futs.add(exec_fut)

            def _on_done(fut: asyncio.Future[Any]) -> None:
                in_flight_futs.discard(fut)
                if not fut.cancelled():
                    fut.exception()

            exec_fut.add_done_callback(_on_done)
            return await asyncio.shield(exec_fut)

        async def _drain_in_flight_threads() -> None:
            while in_flight_futs:
                pending = list(in_flight_futs)
                await asyncio.gather(*pending, return_exceptions=True)
                for fut in pending:
                    if fut.done():
                        in_flight_futs.discard(fut)

        try:
            db_manager.init_db()

            decision_engine = (
                engine
                if engine is not None
                else PredictiveMaintenanceEngine(project_root=project_root)
            )

            async def reset_runtime_all() -> None:
                with epoch_lock:
                    runtime_state["epoch"] += 1
                await _drain_in_flight_threads()
                await asyncio.to_thread(decision_engine.reset_runtime_state)
                await asyncio.to_thread(db_manager.clear_runtime_data)

            async def ingest_telemetry(payload: TelemetryIn) -> PredictionResult:
                with epoch_lock:
                    if runtime_state["closing"]:
                        raise asyncio.CancelledError("Application is shutting down.")
                    call_epoch = int(runtime_state["epoch"])

                eval_result = await _run_tracked_thread(
                    decision_engine.evaluate_telemetry,
                    payload,
                    expected_epoch=call_epoch,
                )
                if eval_result is stale_epoch_sentinel:
                    raise asyncio.CancelledError(
                        "Telemetry epoch invalidated before evaluation."
                    )

                prediction, alarm_transition = eval_result
                if not _is_epoch_active(call_epoch):
                    return prediction

                saved = await _run_tracked_thread(
                    db_manager.save_telemetry,
                    prediction,
                    expected_epoch=call_epoch,
                )
                if saved is stale_epoch_sentinel or not _is_epoch_active(call_epoch):
                    return prediction

                if alarm_transition is not None:
                    alarm_out = await _run_tracked_thread(
                        db_manager.save_alarm,
                        prediction,
                        alarm_transition.previous_status,
                        alarm_transition.severity,
                        alarm_transition.message,
                        expected_epoch=call_epoch,
                    )
                    if alarm_out is stale_epoch_sentinel or not _is_epoch_active(call_epoch):
                        return prediction

                    prediction = prediction.model_copy(update={"alarm_id": alarm_out.id})
                    if not _is_epoch_active(call_epoch):
                        return prediction

                    with decision_engine._lock:
                        if (
                            _is_epoch_active(call_epoch)
                            and prediction.machine_id in decision_engine._fleet_latest
                        ):
                            decision_engine._fleet_latest[prediction.machine_id] = (
                                prediction.model_copy(deep=True)
                            )
                    if not _is_epoch_active(call_epoch):
                        return prediction

                    await ws_manager.broadcast(
                        WSLiveMessage(
                            event="alarm",
                            payload=alarm_out.model_dump(mode="json"),
                        )
                    )

                if not _is_epoch_active(call_epoch):
                    return prediction

                await ws_manager.broadcast(
                    WSLiveMessage(
                        event="telemetry_update",
                        payload=prediction.model_dump(mode="json"),
                    )
                )
                return prediction

            effective_controller: SimulatorControllerProtocol | None = simulator_controller
            if effective_controller is None and attach_default_simulator:
                from simulator.replay_stream import FleetReplaySimulator

                effective_controller = FleetReplaySimulator(
                    ingest_fn=ingest_telemetry,
                    project_root=project_root,
                )

            sim_hook = SimulatorHookManager(controller=effective_controller)

            application.state.db = db_manager
            application.state.engine = decision_engine
            application.state.ws_manager = ws_manager
            application.state.simulator = sim_hook
            application.state.ingest_telemetry = ingest_telemetry
            application.state.reset_runtime_all = reset_runtime_all

            yield
        finally:
            with epoch_lock:
                runtime_state["closing"] = True
                runtime_state["epoch"] += 1
            if sim_hook is not None:
                await sim_hook.shutdown()
            await _drain_in_flight_threads()
            await ws_manager.close_all()
            await asyncio.to_thread(db_manager.dispose)

    application = FastAPI(
        title="Predictive Maintenance & XAI Platform API",
        version="2.0.0",
        description=(
            "Dual-engine real-time RUL regression (NASA C-MAPSS FD001) and 5-class "
            "fault diagnosis (AI4I 2020) platform with TreeExplainer XAI, dynamic "
            "cost-sensitive threshold simulation, SQLite alarm persistence, and "
            "live SCADA WebSocket streaming."
        ),
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=_resolve_cors_origins(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # -------------------------------------------------------------------------
    # Health Endpoints
    # -------------------------------------------------------------------------

    async def _build_health_response(request: Request) -> HealthCheckResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        db_manager: DatabaseManager = request.app.state.db
        ws_manager: ConnectionManager = request.app.state.ws_manager
        sim_hook: SimulatorHookManager = request.app.state.simulator

        meta = decision_engine.get_health_metadata()
        db_ready = await asyncio.to_thread(db_manager.check_connection)
        return HealthCheckResponse(
            status="ok",
            models_loaded=bool(meta["models_loaded"]),
            nasa_model=str(meta["nasa_model"]),
            ai4i_binary_model=str(meta["ai4i_binary_model"]),
            ai4i_multiclass_model=str(meta["ai4i_multiclass_model"]),
            database_ready=db_ready,
            ws_connections=ws_manager.active_count,
            simulator_state=sim_hook.state,
        )

    @application.get("/health", response_model=HealthCheckResponse, tags=["System"])
    async def health_root(request: Request) -> HealthCheckResponse:
        return await _build_health_response(request)

    @application.get("/api/v1/health", response_model=HealthCheckResponse, tags=["System"])
    async def health_v1(request: Request) -> HealthCheckResponse:
        return await _build_health_response(request)

    # -------------------------------------------------------------------------
    # Telemetry & Fleet Endpoints
    # -------------------------------------------------------------------------

    @application.post(
        "/api/v1/telemetry",
        response_model=PredictionResult,
        tags=["Telemetry"],
    )
    async def post_telemetry(
        payload: TelemetryIn,
        request: Request,
    ) -> PredictionResult:
        try:
            return await request.app.state.ingest_telemetry(payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except asyncio.CancelledError as exc:
            current_task = asyncio.current_task()
            if current_task is not None and current_task.cancelling() > 0:
                raise
            raise HTTPException(
                status_code=503,
                detail="Telemetry ingestion interrupted by reset or shutdown.",
            ) from exc

    @application.get(
        "/api/v1/fleet",
        response_model=FleetSnapshotResponse,
        tags=["Telemetry"],
    )
    async def get_fleet(request: Request) -> FleetSnapshotResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        return decision_engine.get_fleet_snapshot()

    @application.get(
        "/api/v1/telemetry/recent",
        tags=["Telemetry"],
    )
    async def get_recent_telemetry(
        request: Request,
        machine_id: str | None = None,
        limit: int = Query(default=50, ge=1, le=500),
    ) -> dict[str, Any]:
        db_manager: DatabaseManager = request.app.state.db
        try:
            rows = await asyncio.to_thread(
                db_manager.get_recent_telemetry,
                machine_id=machine_id,
                limit=limit,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return {"count": len(rows), "items": rows}

    # -------------------------------------------------------------------------
    # What-If & Dynamic Cost Simulation Endpoints (Non-Persistent)
    # -------------------------------------------------------------------------

    @application.post(
        "/api/v1/what-if",
        response_model=WhatIfResponse,
        tags=["Simulation & XAI"],
    )
    async def post_what_if(
        payload: WhatIfRequest,
        request: Request,
    ) -> WhatIfResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        try:
            return await asyncio.to_thread(decision_engine.predict_what_if, payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @application.post(
        "/api/v1/cost-simulation",
        response_model=CostSimulationResponse,
        tags=["Simulation & XAI"],
    )
    async def post_cost_simulation(
        payload: CostSimulationRequest,
        request: Request,
    ) -> CostSimulationResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        try:
            return await asyncio.to_thread(decision_engine.simulate_cost, payload)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    # -------------------------------------------------------------------------
    # Persistent Alarms & Model Lab Metrics Endpoints
    # -------------------------------------------------------------------------

    @application.get(
        "/api/v1/alarms",
        response_model=AlarmsResponse,
        tags=["Alarms"],
    )
    async def get_alarms(
        request: Request,
        machine_id: str | None = None,
        severity: AlarmSeverity | None = None,
        limit: int = Query(default=100, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
    ) -> AlarmsResponse:
        db_manager: DatabaseManager = request.app.state.db
        try:
            return await asyncio.to_thread(
                db_manager.get_alarms,
                machine_id=machine_id,
                severity=severity,
                limit=limit,
                offset=offset,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @application.delete(
        "/api/v1/alarms",
        tags=["Alarms"],
    )
    async def delete_alarms(request: Request) -> dict[str, Any]:
        db_manager: DatabaseManager = request.app.state.db
        ws_manager: ConnectionManager = request.app.state.ws_manager
        deleted_count = await asyncio.to_thread(db_manager.clear_alarms)
        await ws_manager.broadcast_raw(
            {
                "type": "alarms_cleared",
                "event": "alarms_cleared",
                "deleted_count": deleted_count,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )
        return {"status": "ok", "deleted_count": deleted_count}

    @application.get(
        "/api/v1/model-metrics",
        tags=["Model Lab"],
    )
    async def get_model_metrics(request: Request) -> dict[str, Any]:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        return decision_engine.get_model_metrics()

    # -------------------------------------------------------------------------
    # Simulator Control & Status Endpoints
    # -------------------------------------------------------------------------

    @application.post(
        "/api/v1/simulator/control",
        response_model=SimulatorStatusResponse,
        tags=["Simulator"],
    )
    async def post_simulator_control(
        payload: SimulatorControlRequest,
        request: Request,
    ) -> SimulatorStatusResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        ws_manager: ConnectionManager = request.app.state.ws_manager
        sim_hook: SimulatorHookManager = request.app.state.simulator

        async def _on_reset() -> None:
            await request.app.state.reset_runtime_all()

        try:
            status_resp = await sim_hook.handle_control(
                payload,
                on_reset=_on_reset,
                fleet_machine_count=decision_engine.get_fleet_snapshot().machine_count,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        await ws_manager.broadcast(
            WSLiveMessage(
                event="simulator_status",
                payload=status_resp.model_dump(mode="json"),
            )
        )
        return status_resp

    @application.get(
        "/api/v1/simulator/status",
        response_model=SimulatorStatusResponse,
        tags=["Simulator"],
    )
    async def get_simulator_status(request: Request) -> SimulatorStatusResponse:
        decision_engine: PredictiveMaintenanceEngine = request.app.state.engine
        sim_hook: SimulatorHookManager = request.app.state.simulator
        return sim_hook.get_status(
            fleet_machine_count=decision_engine.get_fleet_snapshot().machine_count
        )

    # -------------------------------------------------------------------------
    # Live SCADA WebSocket Endpoint
    # -------------------------------------------------------------------------

    @application.websocket("/ws/live")
    async def websocket_live(websocket: WebSocket) -> None:
        decision_engine: PredictiveMaintenanceEngine = websocket.app.state.engine
        db_manager: DatabaseManager = websocket.app.state.db
        ws_manager: ConnectionManager = websocket.app.state.ws_manager
        sim_hook: SimulatorHookManager = websocket.app.state.simulator

        await ws_manager.connect(websocket)
        try:
            fleet = decision_engine.get_fleet_snapshot().model_dump(mode="json")
            recent_alarms = (
                await asyncio.to_thread(
                    db_manager.get_alarms,
                    machine_id=None,
                    severity=None,
                    limit=50,
                    offset=0,
                )
            ).model_dump(mode="json")
            sim_status = sim_hook.get_status(
                fleet_machine_count=int(fleet["machine_count"])
            ).model_dump(mode="json")

            snapshot_msg = WSLiveMessage(
                event="snapshot",
                payload={
                    "fleet": fleet,
                    "recent_alarms": recent_alarms,
                    "simulator": sim_status,
                },
            )
            await websocket.send_json(snapshot_msg.model_dump(mode="json"))

            while True:
                incoming = await websocket.receive_text()
                if incoming.strip().lower() == "ping":
                    await websocket.send_json(
                        {
                            "event": "pong",
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                        }
                    )
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            await ws_manager.disconnect(websocket)

    return application


app: FastAPI = create_app()


__all__ = [
    "ConnectionManager",
    "DEFAULT_CORS_ORIGINS",
    "SimulatorControllerProtocol",
    "SimulatorHookManager",
    "app",
    "create_app",
]
