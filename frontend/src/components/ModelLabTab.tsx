import {
  AlertCircle,
  Award,
  BarChart3,
  BrainCircuit,
  Cpu,
  FlaskConical,
  Grid3X3,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FAULT_CLASS_LABELS } from "../constants/machines";
import { fetchModelMetrics } from "../services/api";
import type {
  FaultClass,
  FeatureImportanceItem,
  ModelMetricsResponse,
} from "../types/api";

type NasaMetricKey = "rmse" | "r2" | "nasa_score";
type BinaryMatrixMode = "optimal" | "default_050";
type ImportanceEngine = "nasa" | "ai4i";

const NASA_MODEL_ORDER = [
  "random_forest",
  "xgboost",
  "lightgbm",
  "lstm",
] as const;
const FAULT_CLASSES: readonly FaultClass[] = [
  "Normal",
  "TWF",
  "HDF",
  "PWF",
  "OSF",
];

const TOOLTIP_STYLE = {
  backgroundColor: "var(--bg-elevated)",
  borderColor: "var(--border-subtle)",
  borderWidth: "1px",
  borderStyle: "solid" as const,
  borderRadius: "6px",
  fontSize: "12px",
  fontFamily: "var(--font-mono)",
  color: "var(--text-primary)",
  boxShadow: "none",
};

const AXIS_TICK_STYLE = {
  fill: "var(--text-secondary)",
  fontSize: 11,
  fontFamily: "var(--font-mono)",
};

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatTrInt(value: number): string {
  return Math.round(value).toLocaleString("tr-TR");
}

function safeRowPct(value: number, rowSum: number): number {
  return rowSum > 0 ? (value / rowSum) * 100 : 0;
}

interface ImportanceRow extends FeatureImportanceItem {
  shortLabel: string;
  importancePct: number;
}

interface ImportanceTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ImportanceRow }>;
}

function ImportanceTooltip({ active, payload }: ImportanceTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const item = payload[0].payload;
  return (
    <div className="max-w-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]">
      <p className="font-semibold text-[var(--text-primary)]">{item.label}</p>
      <p className="telemetry-num mt-0.5 text-[11px] text-[var(--text-secondary)]">
        Özellik Kodu: {item.feature}
      </p>
      <div className="mt-2 flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-2">
        <span className="text-[var(--text-secondary)]">Önem Payı:</span>
        <span className="telemetry-num font-semibold text-[var(--accent)]">
          %{item.importancePct.toFixed(2)}
        </span>
      </div>
    </div>
  );
}

export function ModelLabTab() {
  const [data, setData] = useState<ModelMetricsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [nasaMetric, setNasaMetric] = useState<NasaMetricKey>("rmse");
  const [binaryMatrixMode, setBinaryMatrixMode] =
    useState<BinaryMatrixMode>("optimal");
  const [importanceEngine, setImportanceEngine] =
    useState<ImportanceEngine>("nasa");

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    setLoading(true);
    setError(null);

    fetchModelMetrics(controller.signal)
      .then((response) => {
        if (!cancelled) {
          setData(response);
        }
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : "Model laboratuvarı metrikleri yüklenemedi."
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [reloadNonce]);

  const nasaModelRows = useMemo(() => {
    if (!data) {
      return [];
    }
    const keys = [
      ...NASA_MODEL_ORDER.filter((k) => k in data.nasa_rul.models),
      ...Object.keys(data.nasa_rul.models).filter(
        (k) => !(NASA_MODEL_ORDER as readonly string[]).includes(k)
      ),
    ];

    return keys.map((key) => {
      const entry = data.nasa_rul.models[key];
      return {
        modelKey: key,
        display_name: entry.display_name,
        model_family: entry.model_family,
        val_metrics: entry.val_metrics,
        test_metrics: entry.test_metrics,
        train_time_sec: entry.train_time_sec,
        valValue: Number(entry.val_metrics[nasaMetric].toFixed(4)),
        testValue: Number(entry.test_metrics[nasaMetric].toFixed(4)),
      };
    });
  }, [data, nasaMetric]);

  const importanceRows = useMemo<ImportanceRow[]>(() => {
    if (!data) {
      return [];
    }
    const rawList =
      importanceEngine === "nasa"
        ? data.nasa_rul.feature_importance.slice(0, 15)
        : data.ai4i_fault.feature_importance;

    return rawList.map((item) => ({
      ...item,
      shortLabel: truncateLabel(item.label, 34),
      importancePct: Number((item.importance * 100).toFixed(2)),
    }));
  }, [data, importanceEngine]);

  if (loading && !data) {
    return (
      <section className="scada-panel flex flex-col items-center justify-center gap-3 p-12 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-[var(--accent)]" />
        <p className="text-sm font-semibold text-[var(--text-primary)]">
          Model Laboratuvarı Raporları Yükleniyor...
        </p>
        <p className="text-xs text-[var(--text-secondary)]">
          <span className="telemetry-num">GET /api/v1/model-metrics</span>{" "}
          üzerinden doğrulanmış ML metrikleri çekiliyor.
        </p>
      </section>
    );
  }

  if (error && !data) {
    return (
      <section
        role="alert"
        className="scada-panel flex flex-col items-center justify-center gap-3 border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] p-10 text-center"
      >
        <AlertCircle className="h-7 w-7 text-[var(--status-critical)]" />
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          Model Metriklerine Erişilemedi
        </h2>
        <p className="max-w-md text-xs text-[var(--text-secondary)]">{error}</p>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          className="scada-btn mt-1 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Yeniden Dene</span>
        </button>
      </section>
    );
  }

  if (!data) {
    return null;
  }

  const { nasa_rul, ai4i_fault, confusion_matrices, cost_curve } = data;
  const bestNasa = nasa_rul.models[nasa_rul.best_model];
  const bestTree = nasa_rul.models[nasa_rul.best_tree_model];
  const binaryDefault = ai4i_fault.binary_test_metrics_default_050;
  const binaryOptimal = ai4i_fault.binary_test_metrics_optimal;
  const mcTest = ai4i_fault.multiclass_test_metrics;

  const activeBinaryCm =
    binaryMatrixMode === "optimal"
      ? confusion_matrices.binary_optimal
      : confusion_matrices.binary_default_050;

  const cm2 = activeBinaryCm.matrix;
  const binRow0Sum = (cm2[0]?.[0] ?? 0) + (cm2[0]?.[1] ?? 0);
  const binRow1Sum = (cm2[1]?.[0] ?? 0) + (cm2[1]?.[1] ?? 0);

  const nasaMetricLabel =
    nasaMetric === "rmse"
      ? "RMSE (Düşük daha iyi)"
      : nasaMetric === "r2"
        ? "R² Skoru (1.0'a yakın daha iyi)"
        : "NASA Asimetrik Skor (Düşük daha iyi)";

  return (
    <div className="space-y-6">
      {/* Üst Başlık ve Yenileme Barı */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <FlaskConical className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Model Laboratuvarı &amp; Doğrulama Raporları
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Veri sızıntısız (%80/%20 unit_id NASA + %70/%15/%15 katmanlı AI4I)
              gerçek eğitim/test kıyaslaması
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          disabled={loading}
          className="scada-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Metrikleri Yenile</span>
        </button>
      </div>

      {/* 1. Üst Özet KPI Şeridi (4 Kart) */}
      <section
        aria-label="Model Laboratuvarı Özet KPI"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        {/* Kart 1: En İyi RUL Modeli */}
        <div className="scada-panel p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>En İyi RUL Modeli</span>
            <Award className="h-4 w-4 text-[var(--status-healthy)]" />
          </div>
          <p className="mt-1.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {bestNasa?.display_name ?? nasa_rul.best_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span>
              Test RMSE:{" "}
              <strong className="text-[var(--status-healthy)]">
                {bestNasa ? bestNasa.test_metrics.rmse.toFixed(2) : "—"}
              </strong>
            </span>
            <span>
              Val RMSE:{" "}
              <strong className="text-[var(--text-primary)]">
                {bestNasa ? bestNasa.val_metrics.rmse.toFixed(2) : "—"}
              </strong>
            </span>
            <span>
              R²:{" "}
              <strong className="text-[var(--text-primary)]">
                {bestNasa ? bestNasa.test_metrics.r2.toFixed(3) : "—"}
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
            {nasa_rul.torch_device}
          </p>
        </div>

        {/* Kart 2: Canlı RUL XAI Motoru */}
        <div className="scada-panel p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Canlı RUL XAI Motoru</span>
            <BrainCircuit className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="mt-1.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {bestTree?.display_name ?? nasa_rul.best_tree_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span>
              Özellik:{" "}
              <strong className="text-[var(--text-primary)]">
                {nasa_rul.n_features}
              </strong>
            </span>
            <span>
              Pencere:{" "}
              <strong className="text-[var(--text-primary)]">
                {nasa_rul.seq_len} döngü
              </strong>
            </span>
            <span>
              Bölme:{" "}
              <strong className="text-[var(--text-primary)]">
                {nasa_rul.train_units_count}/{nasa_rul.val_units_count} motor
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
            shap.TreeExplainer · RUL Tavanı: {nasa_rul.rul_cap} döngü
          </p>
        </div>

        {/* Kart 3: En İyi İkili Arıza Modeli */}
        <div className="scada-panel p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>En İyi İkili Arıza Modeli</span>
            <ShieldCheck className="h-4 w-4 text-[var(--status-healthy)]" />
          </div>
          <p className="telemetry-num mt-1.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {ai4i_fault.best_binary_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span>
              Test ROC-AUC:{" "}
              <strong className="text-[var(--status-healthy)]">
                {binaryDefault.roc_auc.toFixed(4)}
              </strong>
            </span>
            <span>
              Opt. Eşik:{" "}
              <strong className="text-[var(--accent)]">
                {ai4i_fault.optimal_threshold.toFixed(2)}
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--status-healthy)]">
            Val Maliyet Tasarrufu: %{(cost_curve.savings_pct ?? 0).toFixed(1)} (₺
            {formatTrInt(cost_curve.savings_amount ?? 0)})
          </p>
        </div>

        {/* Kart 4: En İyi 5-Sınıflı Teşhis Modeli */}
        <div className="scada-panel p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>5-Sınıflı Arıza Teşhisi</span>
            <Cpu className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="telemetry-num mt-1.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {ai4i_fault.best_multiclass_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span>
              Test Doğruluk:{" "}
              <strong className="text-[var(--status-healthy)]">
                %{(mcTest.accuracy * 100).toFixed(2)}
              </strong>
            </span>
            <span>
              Macro-F1:{" "}
              <strong className="text-[var(--accent)]">
                {mcTest.macro_f1.toFixed(4)}
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
            Weighted-F1: {mcTest.weighted_f1.toFixed(4)} · Bölme:{" "}
            {ai4i_fault.split_counts.train}/{ai4i_fault.split_counts.val}/
            {ai4i_fault.split_counts.test}
          </p>
        </div>
      </section>

      {/* 2. Motor A — NASA C-MAPSS FD001 (4 Model Kıyası) */}
      <section
        aria-label="Motor A NASA RUL Model Kıyaslaması"
        className="scada-panel space-y-5 p-4 sm:p-6"
      >
        <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Motor A — NASA C-MAPSS FD001 RUL Modelleri (RF vs XGBoost vs
                LightGBM vs PyTorch LSTM)
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {nasaMetricLabel}
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="NASA RUL Metrik Seçimi"
            className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
          >
            {(
              [
                { id: "rmse", label: "RMSE" },
                { id: "r2", label: "R²" },
                { id: "nasa_score", label: "NASA Skor" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setNasaMetric(opt.id)}
                className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors ${
                  nasaMetric === opt.id
                    ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 4 Model Kıyaslama Recharts BarChart */}
        <div className="h-64 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={nasaModelRows}
              margin={{ top: 10, right: 18, left: 6, bottom: 4 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey="display_name"
                tick={{
                  fill: "var(--text-primary)",
                  fontSize: 12,
                  fontFamily: "var(--font-sans)",
                }}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={false}
              />
              <YAxis
                tick={AXIS_TICK_STYLE}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                domain={nasaMetric === "r2" ? [0.75, 1] : ["auto", "auto"]}
              />
              <Tooltip
                cursor={{ fill: "rgba(128, 128, 128, 0.08)" }}
                contentStyle={TOOLTIP_STYLE}
              />
              <Legend
                wrapperStyle={{
                  fontSize: "12px",
                  color: "var(--text-secondary)",
                }}
              />
              <Bar
                dataKey="valValue"
                name="Doğrulama (20 Motor)"
                fill="var(--accent)"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="testValue"
                name="Görülmemiş Test (100 Motor)"
                fill="var(--status-healthy)"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 4 Model Detay Tablosu */}
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-secondary)]">
                <th className="px-4 py-3">Model</th>
                <th className="px-4 py-3">Aile</th>
                <th className="px-4 py-3">Val RMSE</th>
                <th className="px-4 py-3">Val R²</th>
                <th className="px-4 py-3">Val NASA Skor</th>
                <th className="px-4 py-3">Test RMSE</th>
                <th className="px-4 py-3">Test R²</th>
                <th className="px-4 py-3">Test NASA Skor</th>
                <th className="px-4 py-3">Süre</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {nasaModelRows.map((row) => {
                const isBest = row.modelKey === nasa_rul.best_model;
                const isTreeShap = row.modelKey === nasa_rul.best_tree_model;
                return (
                  <tr
                    key={row.modelKey}
                    style={
                      isBest
                        ? {
                            backgroundColor:
                              "color-mix(in srgb, var(--status-healthy) 7%, var(--bg-surface))",
                          }
                        : undefined
                    }
                    className={
                      isBest
                        ? ""
                        : "transition-colors hover:bg-[var(--bg-elevated)]"
                    }
                  >
                    <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{row.display_name}</span>
                        {isBest && (
                          <span className="rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-healthy)]">
                            En İyi Genel
                          </span>
                        )}
                        {isTreeShap && (
                          <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                            Canlı SHAP
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--text-secondary)]">
                      {row.model_family === "deep_learning"
                        ? "Derin Öğrenme"
                        : "Ağaç Topluluğu"}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-medium text-[var(--text-primary)]">
                      {row.val_metrics.rmse.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-[var(--text-primary)]">
                      {row.val_metrics.r2.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-[var(--text-secondary)]">
                      {formatTrInt(row.val_metrics.nasa_score)}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-semibold text-[var(--status-healthy)]">
                      {row.test_metrics.rmse.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-[var(--text-primary)]">
                      {row.test_metrics.r2.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-medium text-[var(--text-primary)]">
                      {row.test_metrics.nasa_score.toFixed(1)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-[var(--text-secondary)]">
                      {row.train_time_sec.toFixed(2)} sn
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Motor B — AI4I 2020 Dengesiz Veri (6 İkili Aday) & 5-Sınıf Teşhis */}
      <section
        aria-label="Motor B AI4I Arıza Modelleri"
        className="scada-panel space-y-5 p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Motor B — AI4I 2020 Dengesiz Veri Stratejisi (Class Weight vs
                SMOTE) &amp; 5-Sınıflı Teşhis
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                6 ikili arıza adayının doğrulama kıyası + görülmemiş test (%15,
                n=1500) @0.50 vs @0.09 özeti
              </p>
            </div>
          </div>
          <span className="telemetry-num rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--status-healthy)]">
            Kazanan: {ai4i_fault.best_binary_model} (
            {ai4i_fault.best_binary_strategy})
          </span>
        </div>

        {/* 6 İkili Aday Tablosu */}
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-secondary)]">
                <th className="px-4 py-3">Aday Model</th>
                <th className="px-4 py-3">Dengesizlik Stratejisi</th>
                <th className="px-4 py-3">Val F1</th>
                <th className="px-4 py-3">Val Recall</th>
                <th className="px-4 py-3">Val Precision</th>
                <th className="px-4 py-3">Val ROC-AUC</th>
                <th className="px-4 py-3">Opt. Eşik</th>
                <th className="px-4 py-3">Val Opt. Maliyet</th>
                <th className="px-4 py-3">Süre</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {ai4i_fault.binary_comparison.map((cand) => {
                const isWinner =
                  cand.model_key === ai4i_fault.best_binary_model;
                return (
                  <tr
                    key={cand.model_key}
                    style={
                      isWinner
                        ? {
                            backgroundColor:
                              "color-mix(in srgb, var(--status-healthy) 7%, var(--bg-surface))",
                          }
                        : undefined
                    }
                    className={
                      isWinner
                        ? ""
                        : "transition-colors hover:bg-[var(--bg-elevated)]"
                    }
                  >
                    <td className="px-4 py-2.5 font-semibold text-[var(--text-primary)]">
                      <div className="flex items-center gap-2">
                        <span>{cand.display_name}</span>
                        {isWinner && (
                          <span className="rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-healthy)]">
                            Seçildi
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        {cand.imbalance_strategy}
                      </span>
                    </td>
                    <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--text-primary)]">
                      {cand.val_metrics.f1.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                      {cand.val_metrics.recall.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                      {cand.val_metrics.precision.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--status-healthy)]">
                      {cand.val_metrics.roc_auc.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--accent)]">
                      {cand.val_optimal_threshold.toFixed(2)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                      ₺{formatTrInt(cand.val_optimal_cost)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-[var(--text-secondary)]">
                      {cand.train_time_sec.toFixed(2)} sn
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Görülmemiş Test @0.50 vs @Optimal Özet Şeridi */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="scada-inset p-4">
            <p className="text-xs font-medium text-[var(--status-warning)]">
              Görülmemiş Test @0.50 Eşik
            </p>
            <div className="telemetry-num mt-2 grid grid-cols-2 gap-2 text-xs text-[var(--text-secondary)]">
              <span>F1: {binaryDefault.f1.toFixed(4)}</span>
              <span>Recall: %{(binaryDefault.recall * 100).toFixed(1)}</span>
              <span>FN: {binaryDefault.fn}</span>
              <span>FP: {binaryDefault.fp}</span>
            </div>
            <p className="telemetry-num mt-2 text-xs font-semibold text-[var(--text-primary)]">
              Test Maliyeti: ₺{formatTrInt(binaryDefault.test_cost ?? 0)}
            </p>
          </div>

          <div className="rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-elevated)] p-4">
            <p className="text-xs font-medium text-[var(--status-healthy)]">
              Görülmemiş Test @{binaryOptimal.threshold.toFixed(2)} Optimal Eşik
            </p>
            <div className="telemetry-num mt-2 grid grid-cols-2 gap-2 text-xs text-[var(--text-primary)]">
              <span>F1: {binaryOptimal.f1.toFixed(4)}</span>
              <span className="font-semibold text-[var(--status-healthy)]">
                Recall: %{(binaryOptimal.recall * 100).toFixed(1)}
              </span>
              <span className="font-semibold text-[var(--status-healthy)]">
                FN: {binaryOptimal.fn}
              </span>
              <span>FP: {binaryOptimal.fp}</span>
            </div>
            <p className="telemetry-num mt-2 text-xs font-semibold text-[var(--status-healthy)]">
              Test Maliyeti: ₺{formatTrInt(binaryOptimal.test_cost ?? 0)} (₺
              {formatTrInt(binaryOptimal.test_savings_amount ?? 0)} / %
              {(binaryOptimal.test_savings_pct ?? 0).toFixed(1)} tasarruf)
            </p>
          </div>

          <div className="scada-inset p-4">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              5-Sınıflı Aday Kıyası (Val Macro-F1)
            </p>
            <ul className="mt-2 space-y-1.5 text-xs">
              {ai4i_fault.multiclass_comparison.map((mc) => (
                <li
                  key={mc.model_key}
                  className="flex items-center justify-between gap-2"
                >
                  <span
                    className={
                      mc.model_key === ai4i_fault.best_multiclass_model
                        ? "font-semibold text-[var(--status-healthy)]"
                        : "text-[var(--text-secondary)]"
                    }
                  >
                    {mc.display_name}
                  </span>
                  <span className="telemetry-num text-[var(--text-primary)]">
                    {mc.val_macro_f1.toFixed(4)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 5-Sınıflı Sınıf Bazlı Test Performans Kartları */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-medium text-[var(--text-secondary)]">
            5-Sınıflı Test Performansı (Sınıf Bazlı Precision / Recall / F1 /
            Destek)
          </h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {FAULT_CLASSES.map((cls) => {
              const stat = mcTest.per_class?.[cls];
              const precision = stat?.precision ?? 0;
              const recall = stat?.recall ?? 0;
              const f1 = stat?.f1 ?? 0;
              const support = stat?.support ?? 0;

              return (
                <div key={cls} className="scada-inset p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`telemetry-num rounded-md border px-2 py-0.5 text-xs font-semibold ${
                        cls === "Normal"
                          ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--status-healthy)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      }`}
                    >
                      {cls}
                    </span>
                    <span className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                      n={support}
                    </span>
                  </div>
                  <p
                    className="mt-1.5 truncate text-[11px] text-[var(--text-secondary)]"
                    title={FAULT_CLASS_LABELS[cls]}
                  >
                    {FAULT_CLASS_LABELS[cls]}
                  </p>
                  <div className="telemetry-num mt-2.5 space-y-1 border-t border-[var(--border-subtle)] pt-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">
                        Precision:
                      </span>
                      <span className="text-[var(--text-primary)]">
                        %{(precision * 100).toFixed(1)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">
                        Recall:
                      </span>
                      <span className="text-[var(--text-primary)]">
                        %{(recall * 100).toFixed(1)}
                      </span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span className="text-[var(--text-secondary)]">F1:</span>
                      <span
                        className={
                          f1 >= 0.85
                            ? "text-[var(--status-healthy)]"
                            : f1 > 0
                              ? "text-[var(--status-warning)]"
                              : "text-[var(--text-secondary)]"
                        }
                      >
                        %{(f1 * 100).toFixed(1)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Karmaşıklık Matrisleri (Koyu + Açık Yüksek Kontrastlı) */}
      <section
        aria-label="Karmaşıklık Matrisleri"
        className="grid grid-cols-1 gap-5 xl:grid-cols-12"
      >
        {/* Sol (5/12): İkili 2x2 Karmaşıklık Matrisi */}
        <div className="scada-panel space-y-4 p-4 sm:p-5 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2">
              <Grid3X3 className="h-4 w-4 text-[var(--text-secondary)]" />
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  İkili Arıza Karmaşıklık Matrisi (2×2)
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Satır: Gerçek Sınıf / Sütun: Tahmin Edilen Sınıf
                </p>
              </div>
            </div>

            <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1">
              <button
                type="button"
                onClick={() => setBinaryMatrixMode("optimal")}
                className={`telemetry-num rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  binaryMatrixMode === "optimal"
                    ? "border-[var(--healthy-border)] bg-[var(--bg-elevated)] text-[var(--status-healthy)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                @0.09 Optimal
              </button>
              <button
                type="button"
                onClick={() => setBinaryMatrixMode("default_050")}
                className={`telemetry-num rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  binaryMatrixMode === "default_050"
                    ? "border-[var(--warning-border)] bg-[var(--bg-elevated)] text-[var(--status-warning)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                @0.50 Standart
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-2 text-center text-xs">
              <thead>
                <tr className="text-[11px] font-medium text-[var(--text-secondary)]">
                  <th className="p-1 text-left">Gerçek \ Tahmin</th>
                  <th className="p-1">Normal</th>
                  <th className="p-1">Arıza (Failure)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th className="p-1 text-left font-medium text-[var(--text-primary)]">
                    Normal
                  </th>
                  <td
                    style={{
                      backgroundColor:
                        "color-mix(in srgb, var(--status-healthy) 12%, var(--bg-surface))",
                      borderColor:
                        "color-mix(in srgb, var(--status-healthy) 38%, var(--border-subtle))",
                    }}
                    className="rounded-md border p-3"
                  >
                    <p className="text-[11px] font-medium text-[var(--status-healthy)]">
                      TN (Doğru Normal)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]">
                      {cm2[0]?.[0] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                      %{safeRowPct(cm2[0]?.[0] ?? 0, binRow0Sum).toFixed(1)}
                    </p>
                  </td>
                  <td
                    style={{
                      backgroundColor:
                        "color-mix(in srgb, var(--status-warning) 11%, var(--bg-surface))",
                      borderColor:
                        "color-mix(in srgb, var(--status-warning) 38%, var(--border-subtle))",
                    }}
                    className="rounded-md border p-3"
                  >
                    <p className="text-[11px] font-medium text-[var(--status-warning)]">
                      FP (Yanlış Alarm)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]">
                      {cm2[0]?.[1] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                      %{safeRowPct(cm2[0]?.[1] ?? 0, binRow0Sum).toFixed(1)}
                    </p>
                  </td>
                </tr>
                <tr>
                  <th className="p-1 text-left font-medium text-[var(--text-primary)]">
                    Arıza
                  </th>
                  <td
                    style={{
                      backgroundColor:
                        "color-mix(in srgb, var(--status-critical) 14%, var(--bg-surface))",
                      borderColor:
                        "color-mix(in srgb, var(--status-critical) 45%, var(--border-subtle))",
                    }}
                    className="rounded-md border p-3"
                  >
                    <p className="text-[11px] font-semibold text-[var(--status-critical)]">
                      FN (Kaçırılan Arıza)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]">
                      {cm2[1]?.[0] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                      %{safeRowPct(cm2[1]?.[0] ?? 0, binRow1Sum).toFixed(1)}
                    </p>
                  </td>
                  <td
                    style={{
                      backgroundColor:
                        "color-mix(in srgb, var(--status-healthy) 14%, var(--bg-surface))",
                      borderColor:
                        "color-mix(in srgb, var(--status-healthy) 42%, var(--border-subtle))",
                    }}
                    className="rounded-md border p-3"
                  >
                    <p className="text-[11px] font-medium text-[var(--status-healthy)]">
                      TP (Yakalanan Arıza)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-semibold text-[var(--text-primary)]">
                      {cm2[1]?.[1] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-[var(--text-secondary)]">
                      %{safeRowPct(cm2[1]?.[1] ?? 0, binRow1Sum).toFixed(1)}
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Sağ (7/12): 5x5 Çok Sınıflı Karmaşıklık Matrisi */}
        <div className="scada-panel space-y-4 p-4 sm:p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2">
              <Grid3X3 className="h-4 w-4 text-[var(--text-secondary)]" />
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  5-Sınıflı Arıza Teşhisi Karmaşıklık Matrisi (5×5)
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Satır: Gerçek Sınıf / Sütun: Tahmin Edilen Sınıf (Köşegen:
                  Doğru Tahmin)
                </p>
              </div>
            </div>
            <span className="telemetry-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              Test Doğruluk: %{(mcTest.accuracy * 100).toFixed(2)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] border-separate border-spacing-1.5 text-center text-xs">
              <thead>
                <tr className="text-[11px] font-medium text-[var(--text-secondary)]">
                  <th className="p-1.5 text-left">Gerçek \ Tahmin</th>
                  {confusion_matrices.multiclass_5.labels.map((colLabel) => (
                    <th key={colLabel} className="telemetry-num p-1.5">
                      {colLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {confusion_matrices.multiclass_5.labels.map(
                  (rowLabel, rowIdx) => {
                    const rowValues =
                      confusion_matrices.multiclass_5.matrix[rowIdx] ?? [];
                    const rowSum = rowValues.reduce((acc, v) => acc + v, 0);

                    return (
                      <tr key={rowLabel}>
                        <th className="telemetry-num p-1.5 text-left font-semibold text-[var(--text-primary)]">
                          {rowLabel}
                        </th>
                        {confusion_matrices.multiclass_5.labels.map(
                          (colLabel, colIdx) => {
                            const val = rowValues[colIdx] ?? 0;
                            const pct = safeRowPct(val, rowSum);
                            const isDiag = rowIdx === colIdx;
                            const tintPct = Math.round(
                              Math.min(28, (pct / 100) * 22 + 6)
                            );

                            const cellStyle =
                              val === 0
                                ? {
                                    backgroundColor: "var(--bg-elevated)",
                                    borderColor: "var(--border-subtle)",
                                  }
                                : isDiag
                                  ? {
                                      backgroundColor: `color-mix(in srgb, var(--status-healthy) ${tintPct}%, var(--bg-surface))`,
                                      borderColor:
                                        "color-mix(in srgb, var(--status-healthy) 42%, var(--border-subtle))",
                                    }
                                  : {
                                      backgroundColor: `color-mix(in srgb, var(--status-critical) ${tintPct}%, var(--bg-surface))`,
                                      borderColor:
                                        "color-mix(in srgb, var(--status-critical) 42%, var(--border-subtle))",
                                    };

                            return (
                              <td
                                key={`${rowLabel}-${colLabel}`}
                                style={cellStyle}
                                className="rounded-md border px-2 py-2.5"
                                title={`Gerçek: ${rowLabel} | Tahmin: ${colLabel} | Adet: ${val} (%${pct.toFixed(1)})`}
                              >
                                <div
                                  className={`telemetry-num text-sm font-semibold ${
                                    val === 0
                                      ? "text-[var(--text-secondary)]"
                                      : isDiag
                                        ? "text-[var(--status-healthy)]"
                                        : "text-[var(--status-critical)]"
                                  }`}
                                >
                                  {val}
                                </div>
                                <div className="telemetry-num text-[10px] text-[var(--text-secondary)]">
                                  %{pct.toFixed(0)}
                                </div>
                              </td>
                            );
                          }
                        )}
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 5. Global Özellik Önem Sıralaması */}
      <section
        aria-label="Global Özellik Önem Sıralaması"
        className="scada-panel space-y-4 p-4 sm:p-6"
      >
        <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <BrainCircuit className="h-4 w-4 text-[var(--text-secondary)]" />
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Global Özellik Önem Sıralaması
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Eğitilmiş ağaç modellerinde en yüksek bilgi kazancına sahip
                sensörler ve türetilmiş özellikler
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="Özellik Önemi Motor Seçimi"
            className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1"
          >
            <button
              type="button"
              onClick={() => setImportanceEngine("nasa")}
              className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors ${
                importanceEngine === "nasa"
                  ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Motor A — NASA RUL (İlk 15)
            </button>
            <button
              type="button"
              onClick={() => setImportanceEngine("ai4i")}
              className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors ${
                importanceEngine === "ai4i"
                  ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Motor B — AI4I Arıza (9 Özellik)
            </button>
          </div>
        </div>

        <div className="h-80 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={importanceRows}
              layout="vertical"
              margin={{ top: 6, right: 24, left: 8, bottom: 6 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
                horizontal={false}
              />
              <XAxis
                type="number"
                tick={AXIS_TICK_STYLE}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={{ stroke: "var(--border-subtle)" }}
                tickFormatter={(v: number) => `%${v.toFixed(0)}`}
              />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={220}
                tick={{
                  fill: "var(--text-primary)",
                  fontSize: 11,
                  fontFamily: "var(--font-sans)",
                }}
                axisLine={{ stroke: "var(--border-subtle)" }}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: "rgba(128, 128, 128, 0.08)" }}
                content={<ImportanceTooltip />}
              />
              <Bar
                dataKey="importancePct"
                name="Önem Payı (%)"
                fill={
                  importanceEngine === "nasa"
                    ? "var(--accent)"
                    : "var(--status-healthy)"
                }
                radius={[0, 4, 4, 0]}
                barSize={16}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
