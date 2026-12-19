"""SQLite + SQLAlchemy 2.x persistence layer for Stage 2 Backend.

Provides timezone-safe UTCDateTime storage, TelemetryLog and AlarmLog ORM
models aligned 1-to-1 with backend.schemas, and DatabaseManager supporting
both disk SQLite (WAL mode) and in-memory SQLite (:memory: with StaticPool).

Importing this module has zero disk side effects; database files and tables
are created only when DatabaseManager.init_db() is explicitly called.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import (
    DateTime,
    Float,
    Index,
    Integer,
    String,
    Text,
    create_engine,
    delete,
    event,
    func,
    select,
    text,
)
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy.types import TypeDecorator

from backend.schemas import (
    AlarmOut,
    AlarmSeverity,
    AlarmsResponse,
    HealthStatus,
    PredictionResult,
)

# =============================================================================
# Default Database Location (No Side Effect on Import)
# =============================================================================

DEFAULT_DB_PATH: Path = Path(__file__).resolve().parent / "pdm_platform.db"
DEFAULT_DATABASE_URL: str = f"sqlite:///{DEFAULT_DB_PATH.as_posix()}"

_VALID_SEVERITIES: frozenset[str] = frozenset({"warning", "critical"})


# =============================================================================
# Timezone-Aware UTC DateTime Column Type
# =============================================================================


class UTCDateTime(TypeDecorator[datetime]):
    """Store datetimes normalized to UTC and always read back timezone-aware UTC."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(
        self, value: datetime | None, dialect: Any
    ) -> datetime | None:
        if value is None:
            return None
        if not isinstance(value, datetime):
            raise TypeError(
                f"UTCDateTime expected datetime or None, got {type(value).__name__}."
            )
        if value.tzinfo is None:
            return value
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    def process_result_value(
        self, value: datetime | None, dialect: Any
    ) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


# =============================================================================
# SQLAlchemy 2.x Declarative Base & ORM Models
# =============================================================================


class Base(DeclarativeBase):
    """Declarative base for all platform ORM tables."""


class TelemetryLog(Base):
    """Persistent log of live dual-engine telemetry predictions."""

    __tablename__ = "telemetry_logs"
    __table_args__ = (
        Index("ix_telemetry_machine_ts", "machine_id", "timestamp"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    machine_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    routed_engine: Mapped[str] = mapped_column(String(32), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, index=True)
    cycle: Mapped[int] = mapped_column(Integer, nullable=False)
    health_score: Mapped[float] = mapped_column(Float, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    color: Mapped[str] = mapped_column(String(16), nullable=False)
    predicted_rul: Mapped[float | None] = mapped_column(Float, nullable=True)
    failure_probability: Mapped[float | None] = mapped_column(Float, nullable=True)
    fault_class: Mapped[str | None] = mapped_column(String(32), nullable=True)
    sensors_json: Mapped[str] = mapped_column(Text, nullable=False)
    top_shap_json: Mapped[str] = mapped_column(Text, nullable=False)
    recipe_title: Mapped[str] = mapped_column(String(200), nullable=False)
    inference_ms: Mapped[float] = mapped_column(Float, nullable=False)


class AlarmLog(Base):
    """Persistent log of warning/critical machine health state transitions.

    Column names match backend.schemas.AlarmOut 1-to-1 so
    AlarmOut.model_validate(row) works with zero intermediate mapping.
    """

    __tablename__ = "alarms"
    __table_args__ = (
        Index("ix_alarms_machine_ts", "machine_id", "timestamp"),
        Index("ix_alarms_severity_ts", "severity", "timestamp"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    machine_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    timestamp: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, index=True)
    cycle: Mapped[int] = mapped_column(Integer, nullable=False)
    previous_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    health_score: Mapped[float] = mapped_column(Float, nullable=False)
    predicted_rul: Mapped[float | None] = mapped_column(Float, nullable=True)
    failure_probability: Mapped[float | None] = mapped_column(Float, nullable=True)
    fault_class: Mapped[str | None] = mapped_column(String(32), nullable=True)
    root_cause_sensor: Mapped[str] = mapped_column(String(128), nullable=False)
    recipe_title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)


# =============================================================================
# Database Manager (CRUD, Filtering, Pagination, Lifecycle)
# =============================================================================


class DatabaseManager:
    """Thread-safe SQLite/SQLAlchemy 2.x manager for telemetry and alarm logs."""

    def __init__(self, database_url: str | None = None) -> None:
        resolved_url = (
            database_url
            if database_url is not None
            else os.getenv("DATABASE_URL", DEFAULT_DATABASE_URL)
        )
        self.database_url: str = resolved_url
        parsed_url = make_url(self.database_url)
        self._is_sqlite: bool = parsed_url.drivername.startswith("sqlite")
        self._is_memory: bool = self._is_sqlite and (
            parsed_url.database in (None, "", ":memory:")
            or ":memory:" in self.database_url
        )
        self._sqlite_path: Path | None = (
            Path(parsed_url.database)
            if (self._is_sqlite and not self._is_memory and parsed_url.database)
            else None
        )

        engine_kwargs: dict[str, Any] = {}
        if self._is_sqlite:
            engine_kwargs["connect_args"] = {"check_same_thread": False}
            if self._is_memory:
                engine_kwargs["poolclass"] = StaticPool

        self.engine: Engine = create_engine(self.database_url, **engine_kwargs)
        if self._is_sqlite:
            is_memory = self._is_memory

            @event.listens_for(self.engine, "connect")
            def _configure_sqlite_connection(
                dbapi_connection: Any, _connection_record: Any
            ) -> None:
                cursor = dbapi_connection.cursor()
                try:
                    cursor.execute("PRAGMA foreign_keys=ON;")
                    if not is_memory:
                        cursor.execute("PRAGMA journal_mode=WAL;")
                        cursor.execute("PRAGMA synchronous=NORMAL;")
                        cursor.execute("PRAGMA busy_timeout=5000;")
                finally:
                    cursor.close()

        self.session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            expire_on_commit=False,
        )

    def init_db(self) -> None:
        """Create parent directory (for disk SQLite) and initialize tables idempotently."""
        if self._sqlite_path is not None:
            self._sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        Base.metadata.create_all(bind=self.engine)

    @contextmanager
    def session_scope(self) -> Iterator[Session]:
        """Provide a transactional SQLAlchemy session scope."""
        session = self.session_factory()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def check_connection(self) -> bool:
        """Return True if SELECT 1 succeeds against the configured database."""
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except Exception:
            return False

    def save_telemetry(self, prediction: PredictionResult) -> int:
        """Persist a PredictionResult into telemetry_logs and return its primary key."""
        sensors_json = json.dumps(
            prediction.sensors, allow_nan=False, ensure_ascii=False
        )
        top_shap_json = json.dumps(
            [item.model_dump(mode="json") for item in prediction.top_shap],
            allow_nan=False,
            ensure_ascii=False,
        )

        row = TelemetryLog(
            machine_id=prediction.machine_id,
            source_type=prediction.source_type,
            routed_engine=prediction.routed_engine,
            timestamp=prediction.timestamp,
            cycle=prediction.cycle,
            health_score=prediction.health_score,
            status=prediction.status,
            color=prediction.color,
            predicted_rul=prediction.predicted_rul,
            failure_probability=prediction.failure_probability,
            fault_class=prediction.fault_class,
            sensors_json=sensors_json,
            top_shap_json=top_shap_json,
            recipe_title=prediction.recipe.title,
            inference_ms=prediction.inference_ms,
        )

        with self.session_scope() as session:
            session.add(row)
            session.flush()
            return int(row.id)

    def save_alarm(
        self,
        prediction: PredictionResult,
        previous_status: HealthStatus | None,
        severity: AlarmSeverity,
        message: str,
    ) -> AlarmOut:
        """Persist a warning/critical state-transition alarm and return AlarmOut."""
        if not isinstance(message, str) or not message.strip():
            raise ValueError("Alarm message cannot be empty or whitespace-only.")
        if severity not in _VALID_SEVERITIES:
            raise ValueError(
                f"severity must be one of {sorted(_VALID_SEVERITIES)}, got {severity!r}."
            )

        row = AlarmLog(
            machine_id=prediction.machine_id,
            source_type=prediction.source_type,
            timestamp=prediction.timestamp,
            cycle=prediction.cycle,
            previous_status=previous_status,
            status=prediction.status,
            severity=severity,
            health_score=prediction.health_score,
            predicted_rul=prediction.predicted_rul,
            failure_probability=prediction.failure_probability,
            fault_class=prediction.fault_class,
            root_cause_sensor=prediction.recipe.root_cause_sensor,
            recipe_title=prediction.recipe.title,
            message=message.strip(),
        )

        with self.session_scope() as session:
            session.add(row)
            session.flush()
            session.refresh(row)
            return AlarmOut.model_validate(row)

    def get_alarms(
        self,
        machine_id: str | None = None,
        severity: AlarmSeverity | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> AlarmsResponse:
        """Query persisted alarms with optional filters, newest-first order, and pagination."""
        if limit < 1 or limit > 500:
            raise ValueError(f"limit must be between 1 and 500, got {limit}.")
        if offset < 0:
            raise ValueError(f"offset must be >= 0, got {offset}.")
        if severity is not None and severity not in _VALID_SEVERITIES:
            raise ValueError(
                f"severity must be one of {sorted(_VALID_SEVERITIES)}, got {severity!r}."
            )

        conditions: list[Any] = []
        if machine_id is not None:
            conditions.append(AlarmLog.machine_id == machine_id.strip())
        if severity is not None:
            conditions.append(AlarmLog.severity == severity)

        with self.session_scope() as session:
            count_stmt = select(func.count(AlarmLog.id)).where(*conditions)
            total = int(session.scalar(count_stmt) or 0)

            rows_stmt = (
                select(AlarmLog)
                .where(*conditions)
                .order_by(AlarmLog.timestamp.desc(), AlarmLog.id.desc())
                .offset(offset)
                .limit(limit)
            )
            rows = session.scalars(rows_stmt).all()
            items = [AlarmOut.model_validate(row) for row in rows]

        return AlarmsResponse(
            total=total,
            limit=limit,
            offset=offset,
            items=items,
        )

    def get_recent_telemetry(
        self,
        machine_id: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        """Fetch latest telemetry logs with parsed sensors/SHAP as pure JSON-ready dicts."""
        if limit < 1 or limit > 1000:
            raise ValueError(f"limit must be between 1 and 1000, got {limit}.")

        conditions: list[Any] = []
        if machine_id is not None:
            conditions.append(TelemetryLog.machine_id == machine_id.strip())

        with self.session_scope() as session:
            stmt = (
                select(TelemetryLog)
                .where(*conditions)
                .order_by(TelemetryLog.timestamp.desc(), TelemetryLog.id.desc())
                .limit(limit)
            )
            rows = session.scalars(stmt).all()

        results: list[dict[str, Any]] = []
        for row in rows:
            results.append(
                {
                    "id": int(row.id),
                    "machine_id": row.machine_id,
                    "source_type": row.source_type,
                    "routed_engine": row.routed_engine,
                    "timestamp": row.timestamp.isoformat(),
                    "cycle": int(row.cycle),
                    "health_score": float(row.health_score),
                    "status": row.status,
                    "color": row.color,
                    "predicted_rul": (
                        float(row.predicted_rul)
                        if row.predicted_rul is not None
                        else None
                    ),
                    "failure_probability": (
                        float(row.failure_probability)
                        if row.failure_probability is not None
                        else None
                    ),
                    "fault_class": row.fault_class,
                    "sensors": json.loads(row.sensors_json),
                    "top_shap": json.loads(row.top_shap_json),
                    "recipe_title": row.recipe_title,
                    "inference_ms": float(row.inference_ms),
                }
            )
        return results

    def get_counts(self) -> dict[str, int]:
        """Return total row counts for telemetry_logs and alarms."""
        with self.session_scope() as session:
            telemetry_count = int(
                session.scalar(select(func.count(TelemetryLog.id))) or 0
            )
            alarm_count = int(session.scalar(select(func.count(AlarmLog.id))) or 0)
        return {
            "telemetry_count": telemetry_count,
            "alarm_count": alarm_count,
        }

    def clear_alarms(self) -> int:
        """Delete all alarms rows atomically in a single transaction."""
        with self.session_scope() as session:
            alarm_result = session.execute(delete(AlarmLog))
            return int(alarm_result.rowcount or 0)

    def clear_runtime_data(self) -> dict[str, int]:
        """Delete all telemetry_logs and alarms rows atomically in a single transaction."""
        with self.session_scope() as session:
            tel_result = session.execute(delete(TelemetryLog))
            alarm_result = session.execute(delete(AlarmLog))
            deleted_telemetry = int(tel_result.rowcount or 0)
            deleted_alarms = int(alarm_result.rowcount or 0)
        return {
            "deleted_telemetry": deleted_telemetry,
            "deleted_alarms": deleted_alarms,
        }

    def dispose(self) -> None:
        """Close all pooled connections and release SQLite file handles."""
        self.engine.dispose()


__all__ = [
    "AlarmLog",
    "Base",
    "DEFAULT_DATABASE_URL",
    "DEFAULT_DB_PATH",
    "DatabaseManager",
    "TelemetryLog",
    "UTCDateTime",
]
