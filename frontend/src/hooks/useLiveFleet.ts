import { useCallback, useEffect, useRef, useState } from "react";
import {
  WS_LIVE_URL,
  controlSimulator,
  deleteAlarms,
  fetchHealth,
} from "../services/api";
import type {
  AlarmOut,
  ClearAlarmsResponse,
  HealthCheckResponse,
  PredictionResult,
  SimulatorControlRequest,
  SimulatorStatusResponse,
  WSLiveMessage,
} from "../types/api";

export type WsConnectionStatus = "connecting" | "connected" | "disconnected";

export const MAX_HISTORY_POINTS = 60;
export const MAX_ALARMS = 200;
const PING_INTERVAL_MS = 25_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;

export interface LiveFleetState {
  wsStatus: WsConnectionStatus;
  backendHealth: HealthCheckResponse | null;
  healthError: string | null;
  machines: Record<string, PredictionResult>;
  machineHistory: Record<string, PredictionResult[]>;
  alarms: AlarmOut[];
  simulatorStatus: SimulatorStatusResponse | null;
  lastEventAt: string | null;
  controlLoading: boolean;
  controlError: string | null;
  clearAlarmsLoading: boolean;
  clearAlarmsError: string | null;
  alarmsClearedNonce: number;
  sendSimulatorControl: (
    payload: SimulatorControlRequest
  ) => Promise<SimulatorStatusResponse | null>;
  clearAllAlarms: () => Promise<ClearAlarmsResponse | null>;
  refreshHealth: () => Promise<void>;
}

function appendHistoryPoint(
  prevList: PredictionResult[] | undefined,
  nextPoint: PredictionResult
): PredictionResult[] {
  const current = prevList ?? [];
  const last = current[current.length - 1];
  if (
    last &&
    last.timestamp === nextPoint.timestamp &&
    last.cycle === nextPoint.cycle
  ) {
    return current;
  }
  const merged = [...current, nextPoint];
  if (merged.length > MAX_HISTORY_POINTS) {
    return merged.slice(merged.length - MAX_HISTORY_POINTS);
  }
  return merged;
}

function mergeAlarms(existing: AlarmOut[], incoming: AlarmOut[]): AlarmOut[] {
  const seen = new Set<number>();
  const combined: AlarmOut[] = [];
  for (const item of [...incoming, ...existing]) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      combined.push(item);
      if (combined.length >= MAX_ALARMS) {
        break;
      }
    }
  }
  return combined;
}

function isResetStatusEvent(status: SimulatorStatusResponse): boolean {
  if (status.state !== "idle") {
    return false;
  }
  if (status.active_machines === 0) {
    return true;
  }
  return status.message.toLocaleLowerCase("tr-TR").includes("sıfırlandı");
}

export function useLiveFleet(): LiveFleetState {
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [backendHealth, setBackendHealth] =
    useState<HealthCheckResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [machines, setMachines] = useState<Record<string, PredictionResult>>(
    {}
  );
  const [machineHistory, setMachineHistory] = useState<
    Record<string, PredictionResult[]>
  >({});
  const [alarms, setAlarms] = useState<AlarmOut[]>([]);
  const [simulatorStatus, setSimulatorStatus] =
    useState<SimulatorStatusResponse | null>(null);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [controlLoading, setControlLoading] = useState<boolean>(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [clearAlarmsLoading, setClearAlarmsLoading] = useState<boolean>(false);
  const [clearAlarmsError, setClearAlarmsError] = useState<string | null>(null);
  const [alarmsClearedNonce, setAlarmsClearedNonce] = useState<number>(0);

  const isUnmountedRef = useRef<boolean>(false);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);

  const clearRuntimeBuffers = useCallback(() => {
    setMachines({});
    setMachineHistory({});
    setAlarms([]);
    setAlarmsClearedNonce((n) => n + 1);
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const health = await fetchHealth();
      if (!isUnmountedRef.current) {
        setBackendHealth(health);
        setHealthError(null);
      }
    } catch (err) {
      if (!isUnmountedRef.current) {
        setBackendHealth(null);
        setHealthError(
          err instanceof Error
            ? err.message
            : "Backend sağlık kontrolüne erişilemedi."
        );
      }
    }
  }, []);

  const handleLiveMessage = useCallback(
    (msg: WSLiveMessage) => {
      if (isUnmountedRef.current) {
        return;
      }

      if (msg.event === "pong") {
        return;
      }

      if (msg.event === "alarms_cleared" || ("type" in msg && msg.type === "alarms_cleared")) {
        setAlarms([]);
        setAlarmsClearedNonce((n) => n + 1);
        if (msg.timestamp) {
          setLastEventAt(msg.timestamp);
        }
        return;
      }

      setLastEventAt(msg.timestamp);

      if (msg.event === "snapshot") {
        const snapshotMachines = msg.payload.fleet.machines ?? {};
        setMachines(snapshotMachines);
        setMachineHistory((prev) => {
          const next: Record<string, PredictionResult[]> = {};
          for (const [machineId, pred] of Object.entries(snapshotMachines)) {
            next[machineId] = appendHistoryPoint(prev[machineId], pred);
          }
          return next;
        });
        setAlarms(mergeAlarms([], msg.payload.recent_alarms.items ?? []));
        setSimulatorStatus(msg.payload.simulator);
        return;
      }

      if (msg.event === "telemetry_update") {
        const pred = msg.payload;
        setMachines((prev) => ({
          ...prev,
          [pred.machine_id]: pred,
        }));
        setMachineHistory((prev) => ({
          ...prev,
          [pred.machine_id]: appendHistoryPoint(prev[pred.machine_id], pred),
        }));
        return;
      }

      if (msg.event === "alarm") {
        const incomingAlarm = msg.payload;
        setAlarms((prev) => mergeAlarms(prev, [incomingAlarm]));
        return;
      }

      if (msg.event === "simulator_status") {
        const nextStatus = msg.payload;
        setSimulatorStatus(nextStatus);
        if (isResetStatusEvent(nextStatus)) {
          clearRuntimeBuffers();
        }
      }
    },
    [clearRuntimeBuffers]
  );

  useEffect(() => {
    isUnmountedRef.current = false;

    const clearTimers = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (isUnmountedRef.current) {
        return;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      const attempt = reconnectAttemptRef.current;
      const delay = Math.min(
        RECONNECT_BASE_MS * Math.pow(2, attempt),
        RECONNECT_MAX_MS
      );
      reconnectAttemptRef.current = Math.min(attempt + 1, 10);

      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!isUnmountedRef.current) {
          connect();
        }
      }, delay);
    };

    const connect = () => {
      if (isUnmountedRef.current) {
        return;
      }
      clearTimers();

      if (socketRef.current) {
        const prevSocket = socketRef.current;
        prevSocket.onopen = null;
        prevSocket.onmessage = null;
        prevSocket.onerror = null;
        prevSocket.onclose = null;
        prevSocket.close();
        socketRef.current = null;
      }

      setWsStatus("connecting");

      let ws: WebSocket;
      try {
        ws = new WebSocket(WS_LIVE_URL);
      } catch {
        setWsStatus("disconnected");
        scheduleReconnect();
        return;
      }

      socketRef.current = ws;

      ws.onopen = () => {
        if (isUnmountedRef.current || socketRef.current !== ws) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setWsStatus("connected");
        void refreshHealth();

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, PING_INTERVAL_MS);
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (isUnmountedRef.current || socketRef.current !== ws) {
          return;
        }
        try {
          const parsed = JSON.parse(event.data) as WSLiveMessage;
          if (
            parsed &&
            typeof parsed === "object" &&
            ("event" in parsed || "type" in parsed)
          ) {
            handleLiveMessage(parsed);
          }
        } catch {
          // Geçersiz JSON çerçevesi yoksayılır.
        }
      };

      ws.onerror = () => {
        if (isUnmountedRef.current || socketRef.current !== ws) {
          return;
        }
        // Hata sonrası tarayıcı onclose tetikler; yeniden bağlanma orada planlanır.
      };

      ws.onclose = () => {
        if (isUnmountedRef.current || socketRef.current !== ws) {
          return;
        }
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        socketRef.current = null;
        setWsStatus("disconnected");
        scheduleReconnect();
      };
    };

    void refreshHealth();
    connect();

    return () => {
      isUnmountedRef.current = true;
      clearTimers();
      const activeWs = socketRef.current;
      socketRef.current = null;
      if (activeWs) {
        activeWs.onopen = null;
        activeWs.onmessage = null;
        activeWs.onerror = null;
        activeWs.onclose = null;
        activeWs.close();
      }
    };
  }, [handleLiveMessage, refreshHealth]);

  const sendSimulatorControl = useCallback(
    async (
      payload: SimulatorControlRequest
    ): Promise<SimulatorStatusResponse | null> => {
      setControlLoading(true);
      setControlError(null);
      try {
        const result = await controlSimulator(payload);
        if (!isUnmountedRef.current) {
          setSimulatorStatus(result);
          if (payload.action === "reset") {
            clearRuntimeBuffers();
          }
        }
        return result;
      } catch (err) {
        if (!isUnmountedRef.current) {
          setControlError(
            err instanceof Error
              ? err.message
              : "Simülatör kontrol komutu gönderilemedi."
          );
        }
        return null;
      } finally {
        if (!isUnmountedRef.current) {
          setControlLoading(false);
        }
      }
    },
    [clearRuntimeBuffers]
  );

  const clearAllAlarms = useCallback(async (): Promise<ClearAlarmsResponse | null> => {
    setClearAlarmsLoading(true);
    setClearAlarmsError(null);
    try {
      const result = await deleteAlarms();
      if (!isUnmountedRef.current) {
        setAlarms([]);
        setAlarmsClearedNonce((n) => n + 1);
      }
      return result;
    } catch (err) {
      if (!isUnmountedRef.current) {
        setClearAlarmsError(
          err instanceof Error
            ? err.message
            : "Alarmlar temizlenirken hata oluştu."
        );
      }
      return null;
    } finally {
      if (!isUnmountedRef.current) {
        setClearAlarmsLoading(false);
      }
    }
  }, []);

  return {
    wsStatus,
    backendHealth,
    healthError,
    machines,
    machineHistory,
    alarms,
    simulatorStatus,
    lastEventAt,
    controlLoading,
    controlError,
    clearAlarmsLoading,
    clearAlarmsError,
    alarmsClearedNonce,
    sendSimulatorControl,
    clearAllAlarms,
    refreshHealth,
  };
}
