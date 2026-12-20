import type {
  AlarmSeverity,
  AlarmsResponse,
  ClearAlarmsResponse,
  CostSimulationRequest,
  CostSimulationResponse,
  FleetSnapshotResponse,
  HealthCheckResponse,
  ModelMetricsResponse,
  SimulatorControlRequest,
  SimulatorStatusResponse,
  TelemetryRecentResponse,
  WhatIfRequest,
  WhatIfResponse,
} from "../types/api";

function resolveApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (raw === undefined) {
    return "http://127.0.0.1:8000";
  }
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "/") {
    return "";
  }
  return trimmed.replace(/\/+$/, "");
}

export const API_BASE_URL: string = resolveApiBaseUrl();

function deriveWsLiveUrl(apiBaseUrl: string): string {
  const configured = import.meta.env.VITE_WS_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (apiBaseUrl === "") {
    if (typeof window !== "undefined" && window.location) {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      return `${protocol}//${window.location.host}/ws/live`;
    }
    return "ws://127.0.0.1:8000/ws/live";
  }
  if (apiBaseUrl.startsWith("https://")) {
    return `${apiBaseUrl.replace(/^https:\/\//, "wss://")}/ws/live`;
  }
  if (apiBaseUrl.startsWith("http://")) {
    return `${apiBaseUrl.replace(/^http:\/\//, "ws://")}/ws/live`;
  }
  return "ws://127.0.0.1:8000/ws/live";
}

export const WS_LIVE_URL: string = deriveWsLiveUrl(API_BASE_URL);

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly path: string;

  constructor(status: number, detail: string, path: string) {
    super(`API Hatası (${status}): ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.path = path;
  }
}

function extractFastApiDetail(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") {
    return fallback;
  }
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) {
    return detail.trim();
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const messages = detail
      .map((entry) => {
        if (entry && typeof entry === "object") {
          const rec = entry as { loc?: unknown[]; msg?: unknown };
          const loc = Array.isArray(rec.loc) ? rec.loc.join(".") : "";
          const msg = typeof rec.msg === "string" ? rec.msg : "";
          return loc ? `${loc}: ${msg}` : msg;
        }
        return String(entry);
      })
      .filter(Boolean);
    if (messages.length > 0) {
      return messages.join(" | ");
    }
  }
  return fallback;
}

export async function requestJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API_BASE_URL}${normalizedPath}`;

  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
    });
  } catch (err) {
    const reason =
      err instanceof Error
        ? err.message
        : "Backend sunucusuna ulaşılamadı.";
    throw new ApiError(0, `Ağ hatası: ${reason}`, normalizedPath);
  }

  const contentType = response.headers.get("content-type") ?? "";
  let parsedBody: unknown = null;
  if (contentType.includes("application/json")) {
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = null;
    }
  } else {
    const rawText = await response.text().catch(() => "");
    parsedBody = rawText || null;
  }

  if (!response.ok) {
    const fallback =
      typeof parsedBody === "string" && parsedBody.trim()
        ? parsedBody.trim()
        : response.statusText || "İstek başarısız oldu.";
    const detail = extractFastApiDetail(parsedBody, fallback);
    throw new ApiError(response.status, detail, normalizedPath);
  }

  return parsedBody as T;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthCheckResponse> {
  return requestJson<HealthCheckResponse>("/api/v1/health", { signal });
}

export function fetchFleet(signal?: AbortSignal): Promise<FleetSnapshotResponse> {
  return requestJson<FleetSnapshotResponse>("/api/v1/fleet", { signal });
}

export interface FetchAlarmsParams {
  machine_id?: string;
  severity?: AlarmSeverity;
  limit?: number;
  offset?: number;
}

export function fetchAlarms(
  params?: FetchAlarmsParams,
  signal?: AbortSignal
): Promise<AlarmsResponse> {
  const qs = new URLSearchParams();
  if (params?.machine_id) {
    qs.set("machine_id", params.machine_id);
  }
  if (params?.severity) {
    qs.set("severity", params.severity);
  }
  if (typeof params?.limit === "number") {
    qs.set("limit", String(params.limit));
  }
  if (typeof params?.offset === "number") {
    qs.set("offset", String(params.offset));
  }
  const query = qs.toString();
  return requestJson<AlarmsResponse>(
    query ? `/api/v1/alarms?${query}` : "/api/v1/alarms",
    { signal }
  );
}

export function deleteAlarms(): Promise<ClearAlarmsResponse> {
  return requestJson<ClearAlarmsResponse>("/api/v1/alarms", {
    method: "DELETE",
  });
}

export interface FetchRecentTelemetryParams {
  machine_id?: string;
  limit?: number;
}

export function fetchRecentTelemetry(
  params?: FetchRecentTelemetryParams,
  signal?: AbortSignal
): Promise<TelemetryRecentResponse> {
  const qs = new URLSearchParams();
  if (params?.machine_id) {
    qs.set("machine_id", params.machine_id);
  }
  if (typeof params?.limit === "number") {
    qs.set("limit", String(params.limit));
  }
  const query = qs.toString();
  return requestJson<TelemetryRecentResponse>(
    query ? `/api/v1/telemetry/recent?${query}` : "/api/v1/telemetry/recent",
    { signal }
  );
}

export function fetchModelMetrics(
  signal?: AbortSignal
): Promise<ModelMetricsResponse> {
  return requestJson<ModelMetricsResponse>("/api/v1/model-metrics", { signal });
}

export function fetchSimulatorStatus(
  signal?: AbortSignal
): Promise<SimulatorStatusResponse> {
  return requestJson<SimulatorStatusResponse>("/api/v1/simulator/status", {
    signal,
  });
}

export function controlSimulator(
  payload: SimulatorControlRequest
): Promise<SimulatorStatusResponse> {
  return requestJson<SimulatorStatusResponse>("/api/v1/simulator/control", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function postWhatIf(
  payload: WhatIfRequest,
  signal?: AbortSignal
): Promise<WhatIfResponse> {
  return requestJson<WhatIfResponse>("/api/v1/what-if", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function postCostSimulation(
  payload: CostSimulationRequest,
  signal?: AbortSignal
): Promise<CostSimulationResponse> {
  return requestJson<CostSimulationResponse>("/api/v1/cost-simulation", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}
