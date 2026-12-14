"""Stage 3 live fleet telemetry replay simulator package.

Lazily re-exports the read-only unseen test-profile loader, the async
FleetReplaySimulator compatible with backend.main.SimulatorControllerProtocol
(structural typing without circular imports), and the standalone httpx CLI
stream runner. Lazy PEP 562 exports prevent runpy RuntimeWarning when executing
``python -m simulator.replay_stream``.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from simulator.replay_stream import (
        DEFAULT_PROJECT_ROOT,
        EXPECTED_MACHINE_IDS,
        SPEED_INTERVAL_SECONDS,
        FleetReplaySimulator,
        MachineProfile,
        build_arg_parser,
        load_fleet_profiles,
        main,
        run_cli_stream,
    )

__all__ = [
    "DEFAULT_PROJECT_ROOT",
    "EXPECTED_MACHINE_IDS",
    "SPEED_INTERVAL_SECONDS",
    "MachineProfile",
    "FleetReplaySimulator",
    "load_fleet_profiles",
    "run_cli_stream",
    "build_arg_parser",
    "main",
]


def __getattr__(name: str) -> Any:
    if name in __all__:
        from simulator import replay_stream

        return getattr(replay_stream, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def __dir__() -> list[str]:
    return sorted(list(globals().keys()) + __all__)
