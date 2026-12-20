"""Shared pytest fixtures for ML, Backend, and Simulator test suites."""

from __future__ import annotations

import shutil
import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest

from backend.database import DEFAULT_DB_PATH
from backend.engine import PredictiveMaintenanceEngine
from backend.verify_backend import (
    _VerificationContext as BackendVerificationContext,
    _snapshot_ml_hashes as snapshot_backend_hashes,
)
from simulator.verify_simulator import (
    _VerificationContext as SimulatorVerificationContext,
    _snapshot_ml_hashes as snapshot_simulator_hashes,
)

REPO_ROOT: Path = Path(__file__).resolve().parent.parent


def _safe_rmtree(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path, ignore_errors=True)


@pytest.fixture(scope="session")
def project_root() -> Path:
    return REPO_ROOT


@pytest.fixture(scope="session")
def shared_engine(project_root: Path) -> PredictiveMaintenanceEngine:
    return PredictiveMaintenanceEngine(project_root=project_root)


@pytest.fixture(scope="session")
def backend_ctx(
    project_root: Path,
    shared_engine: PredictiveMaintenanceEngine,
) -> Iterator[BackendVerificationContext]:
    tmp_dir = Path(tempfile.mkdtemp(prefix="pdm_pytest_backend_"))
    ctx = BackendVerificationContext(
        project_root=project_root,
        temp_dir=tmp_dir,
        initial_hashes=snapshot_backend_hashes(project_root),
        shared_engine=shared_engine,
    )
    try:
        yield ctx
    finally:
        shared_engine.reset_runtime_state()
        _safe_rmtree(tmp_dir)
        assert not DEFAULT_DB_PATH.exists(), f"Unexpected default DB created: {DEFAULT_DB_PATH}"


@pytest.fixture(scope="session")
def simulator_ctx(
    project_root: Path,
    shared_engine: PredictiveMaintenanceEngine,
) -> Iterator[SimulatorVerificationContext]:
    tmp_dir = Path(tempfile.mkdtemp(prefix="pdm_pytest_simulator_"))
    ctx = SimulatorVerificationContext(
        project_root=project_root,
        temp_dir=tmp_dir,
        initial_hashes=snapshot_simulator_hashes(project_root),
        shared_engine=shared_engine,
    )
    try:
        yield ctx
    finally:
        shared_engine.reset_runtime_state()
        _safe_rmtree(tmp_dir)
        assert not DEFAULT_DB_PATH.exists(), f"Unexpected default DB created: {DEFAULT_DB_PATH}"
