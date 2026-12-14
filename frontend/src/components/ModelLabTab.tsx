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

const NASA_MODEL_ORDER = ["random_forest", "xgboost", "lightgbm", "lstm"] as const;
const FAULT_CLASSES: readonly FaultClass[] = ["Normal", "TWF", "HDF", "PWF", "OSF"];

const DARK_TOOLTIP_STYLE = {
  backgroundColor: "#0B1120",
  borderColor: "#334155",
  borderRadius: "8px",
  fontSize: "12px",
  color: "#F1F5F9",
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
    <div className="max-w-xs rounded-lg border border-slate-700 bg-[#0B1120]/95 p-3 text-xs shadow-xl backdrop-blur">
      <p className="font-semibold text-slate-100">{item.label}</p>
      <p className="telemetry-num mt-0.5 text-[11px] text-slate-400">
        Özellik Kodu: {item.feature}
      </p>
      <div className="mt-2 flex items-center justify-between gap-4 border-t border-slate-800 pt-2">
        <span className="text-slate-400">Önem Payı:</span>
        <span className="telemetry-num font-bold text-sky-300">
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

  // Motor A: 4 RUL modeli grafik verisi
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

  // Global özellik önem sıralaması grafik verisi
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
        <Loader2 className="h-8 w-8 animate-spin text-sky-400" />
        <p className="text-sm font-semibold text-slate-200">
          Model Laboratuvarı Raporları Yükleniyor...
        </p>
        <p className="text-xs text-slate-400">
          GET /api/v1/model-metrics üzerinden doğrulanmış ML metrikleri çekiliyor.
        </p>
      </section>
    );
  }

  if (error && !data) {
    return (
      <section
        role="alert"
        className="scada-panel flex flex-col items-center justify-center gap-3 border-red-500/40 bg-red-500/5 p-10 text-center"
      >
        <AlertCircle className="h-8 w-8 text-red-400" />
        <h2 className="text-sm font-bold text-red-200">
          Model Metriklerine Erişilemedi
        </h2>
        <p className="max-w-md text-xs text-red-200/80">{error}</p>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-100 transition-colors hover:bg-red-500/30"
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
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/35 bg-sky-500/10 text-sky-400">
            <FlaskConical className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100 sm:text-lg">
              Model Laboratuvarı &amp; Doğrulama Raporları
            </h2>
            <p className="text-xs text-slate-400">
              Veri sızıntısız (%80/%20 unit_id NASA + %70/%15/%15 katmanlı AI4I)
              gerçek eğitim/test kıyaslaması
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-sky-500/45 hover:bg-sky-500/15 hover:text-sky-200 disabled:opacity-50"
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
        <div className="scada-panel border-emerald-500/30 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
            <span>En İyi RUL Modeli</span>
            <Award className="h-4 w-4" />
          </div>
          <p className="mt-1.5 text-base font-bold text-slate-100">
            {bestNasa?.display_name ?? nasa_rul.best_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300">
            <span>
              Test RMSE:{" "}
              <strong className="text-emerald-300">
                {bestNasa ? bestNasa.test_metrics.rmse.toFixed(2) : "—"}
              </strong>
            </span>
            <span>
              Val RMSE:{" "}
              <strong>
                {bestNasa ? bestNasa.val_metrics.rmse.toFixed(2) : "—"}
              </strong>
            </span>
            <span>
              R²:{" "}
              <strong>
                {bestNasa ? bestNasa.test_metrics.r2.toFixed(3) : "—"}
              </strong>
            </span>
          </div>
          <p className="mt-2 truncate rounded bg-[#0B1120] px-2 py-1 text-[10px] text-sky-300">
            {nasa_rul.torch_device}
          </p>
        </div>

        {/* Kart 2: Canlı RUL XAI Motoru */}
        <div className="scada-panel border-sky-500/30 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-sky-300">
            <span>Canlı RUL XAI Motoru</span>
            <BrainCircuit className="h-4 w-4" />
          </div>
          <p className="mt-1.5 text-base font-bold text-slate-100">
            {bestTree?.display_name ?? nasa_rul.best_tree_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300">
            <span>
              Özellik: <strong className="text-sky-300">{nasa_rul.n_features}</strong>
            </span>
            <span>
              Pencere: <strong>{nasa_rul.seq_len} döngü</strong>
            </span>
            <span>
              Bölme:{" "}
              <strong>
                {nasa_rul.train_units_count}/{nasa_rul.val_units_count} motor
              </strong>
            </span>
          </div>
          <p className="mt-2 rounded bg-[#0B1120] px-2 py-1 text-[10px] text-slate-300">
            shap.TreeExplainer · RUL Tavanı: {nasa_rul.rul_cap} döngü
          </p>
        </div>

        {/* Kart 3: En İyi İkili Arıza Modeli */}
        <div className="scada-panel border-emerald-500/30 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
            <span>En İyi İkili Arıza Modeli</span>
            <ShieldCheck className="h-4 w-4" />
          </div>
          <p className="mt-1.5 text-base font-bold text-slate-100">
            {ai4i_fault.best_binary_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300">
            <span>
              Test ROC-AUC:{" "}
              <strong className="text-emerald-300">
                {binaryDefault.roc_auc.toFixed(4)}
              </strong>
            </span>
            <span>
              Opt. Eşik:{" "}
              <strong className="text-sky-300">
                {ai4i_fault.optimal_threshold.toFixed(2)}
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 rounded bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">
            Val Maliyet Tasarrufu: %{(cost_curve.savings_pct ?? 0).toFixed(1)} (₺
            {formatTrInt(cost_curve.savings_amount ?? 0)})
          </p>
        </div>

        {/* Kart 4: En İyi 5-Sınıflı Teşhis Modeli */}
        <div className="scada-panel border-sky-500/30 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-sky-300">
            <span>5-Sınıflı Arıza Teşhisi</span>
            <Cpu className="h-4 w-4" />
          </div>
          <p className="mt-1.5 text-base font-bold text-slate-100">
            {ai4i_fault.best_multiclass_model}
          </p>
          <div className="telemetry-num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300">
            <span>
              Test Doğruluk:{" "}
              <strong className="text-emerald-300">
                %{(mcTest.accuracy * 100).toFixed(2)}
              </strong>
            </span>
            <span>
              Macro-F1:{" "}
              <strong className="text-sky-300">
                {mcTest.macro_f1.toFixed(4)}
              </strong>
            </span>
          </div>
          <p className="telemetry-num mt-2 rounded bg-[#0B1120] px-2 py-1 text-[10px] text-slate-300">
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
        <div className="flex flex-col gap-3 border-b border-slate-800 pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-sky-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-100 sm:text-base">
                Motor A — NASA C-MAPSS FD001 RUL Modelleri (RF vs XGBoost vs
                LightGBM vs PyTorch LSTM)
              </h3>
              <p className="text-xs text-slate-400">{nasaMetricLabel}</p>
            </div>
          </div>

          <div
            role="group"
            aria-label="NASA RUL Metrik Seçimi"
            className="inline-flex rounded-lg border border-slate-800 bg-[#0B1120] p-1"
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
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  nasaMetric === opt.id
                    ? "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                    : "text-slate-400 hover:text-slate-200"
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
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
              <XAxis
                dataKey="display_name"
                tick={{ fill: "#E2E8F0", fontSize: 12 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "#94A3B8", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                domain={nasaMetric === "r2" ? [0.75, 1] : ["auto", "auto"]}
              />
              <Tooltip contentStyle={DARK_TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              <Bar
                dataKey="valValue"
                name="Doğrulama (20 Motor)"
                fill="#38BDF8"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="testValue"
                name="Görülmemiş Test (100 Motor)"
                fill="#10B981"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 4 Model Detay Tablosu */}
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B1120]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
            <tbody className="divide-y divide-slate-800/80">
              {nasaModelRows.map((row) => {
                const isBest = row.modelKey === nasa_rul.best_model;
                const isTreeShap = row.modelKey === nasa_rul.best_tree_model;
                return (
                  <tr
                    key={row.modelKey}
                    className={
                      isBest
                        ? "bg-emerald-500/10"
                        : "transition-colors hover:bg-slate-800/35"
                    }
                  >
                    <td className="px-4 py-3 font-semibold text-slate-100">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{row.display_name}</span>
                        {isBest && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-inset ring-emerald-500/40">
                            En İyi Genel
                          </span>
                        )}
                        {isTreeShap && (
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300 ring-1 ring-inset ring-sky-500/40">
                            Canlı SHAP
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {row.model_family === "deep_learning"
                        ? "Derin Öğrenme"
                        : "Ağaç Topluluğu"}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-semibold text-slate-200">
                      {row.val_metrics.rmse.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-slate-200">
                      {row.val_metrics.r2.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-slate-300">
                      {formatTrInt(row.val_metrics.nasa_score)}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-bold text-emerald-300">
                      {row.test_metrics.rmse.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-slate-200">
                      {row.test_metrics.r2.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-3 font-semibold text-slate-200">
                      {row.test_metrics.nasa_score.toFixed(1)}
                    </td>
                    <td className="telemetry-num px-4 py-3 text-slate-400">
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-100 sm:text-base">
                Motor B — AI4I 2020 Dengesiz Veri Stratejisi (Class Weight vs
                SMOTE) &amp; 5-Sınıflı Teşhis
              </h3>
              <p className="text-xs text-slate-400">
                6 ikili arıza adayının doğrulama kıyası + görülmemiş test (%15,
                n=1500) @0.50 vs @0.09 özeti
              </p>
            </div>
          </div>
          <span className="telemetry-num rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
            Kazanan: {ai4i_fault.best_binary_model} (
            {ai4i_fault.best_binary_strategy})
          </span>
        </div>

        {/* 6 İkili Aday Tablosu */}
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B1120]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
            <tbody className="divide-y divide-slate-800/80">
              {ai4i_fault.binary_comparison.map((cand) => {
                const isWinner =
                  cand.model_key === ai4i_fault.best_binary_model;
                const isSmote = cand.imbalance_strategy === "smote";
                return (
                  <tr
                    key={cand.model_key}
                    className={
                      isWinner
                        ? "bg-emerald-500/10"
                        : "transition-colors hover:bg-slate-800/35"
                    }
                  >
                    <td className="px-4 py-2.5 font-semibold text-slate-100">
                      <div className="flex items-center gap-2">
                        <span>{cand.display_name}</span>
                        {isWinner && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-inset ring-emerald-500/40">
                            Seçildi
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`telemetry-num rounded px-2 py-0.5 text-[10px] font-bold ${
                          isSmote
                            ? "bg-purple-500/15 text-purple-300 ring-1 ring-inset ring-purple-500/35"
                            : "bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/35"
                        }`}
                      >
                        {cand.imbalance_strategy}
                      </span>
                    </td>
                    <td className="telemetry-num px-4 py-2.5 font-bold text-slate-100">
                      {cand.val_metrics.f1.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-slate-200">
                      {cand.val_metrics.recall.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-slate-200">
                      {cand.val_metrics.precision.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-emerald-300">
                      {cand.val_metrics.roc_auc.toFixed(4)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-sky-300">
                      {cand.val_optimal_threshold.toFixed(2)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-slate-200">
                      ₺{formatTrInt(cand.val_optimal_cost)}
                    </td>
                    <td className="telemetry-num px-4 py-2.5 text-slate-400">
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
          <div className="rounded-xl border border-slate-800 bg-[#0B1120]/80 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Görülmemiş Test @0.50 Eşik
            </p>
            <div className="telemetry-num mt-2 grid grid-cols-2 gap-2 text-xs text-slate-300">
              <span>F1: {binaryDefault.f1.toFixed(4)}</span>
              <span>Recall: %{(binaryDefault.recall * 100).toFixed(1)}</span>
              <span>FN: {binaryDefault.fn}</span>
              <span>FP: {binaryDefault.fp}</span>
            </div>
            <p className="telemetry-num mt-2 text-xs font-bold text-slate-200">
              Test Maliyeti: ₺{formatTrInt(binaryDefault.test_cost ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Görülmemiş Test @{binaryOptimal.threshold.toFixed(2)} Optimal Eşik
            </p>
            <div className="telemetry-num mt-2 grid grid-cols-2 gap-2 text-xs text-slate-200">
              <span>F1: {binaryOptimal.f1.toFixed(4)}</span>
              <span className="font-bold text-emerald-300">
                Recall: %{(binaryOptimal.recall * 100).toFixed(1)}
              </span>
              <span className="font-bold text-emerald-300">
                FN: {binaryOptimal.fn}
              </span>
              <span>FP: {binaryOptimal.fp}</span>
            </div>
            <p className="telemetry-num mt-2 text-xs font-bold text-emerald-300">
              Test Maliyeti: ₺{formatTrInt(binaryOptimal.test_cost ?? 0)} (₺
              {formatTrInt(binaryOptimal.test_savings_amount ?? 0)} / %
              {(binaryOptimal.test_savings_pct ?? 0).toFixed(1)} tasarruf)
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0B1120]/80 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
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
                        ? "font-bold text-emerald-300"
                        : "text-slate-300"
                    }
                  >
                    {mc.display_name}
                  </span>
                  <span className="telemetry-num text-slate-200">
                    {mc.val_macro_f1.toFixed(4)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 5-Sınıflı Sınıf Bazlı Test Performans Kartları */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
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
                <div
                  key={cls}
                  className="rounded-xl border border-slate-800 bg-[#0B1120]/75 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-xs font-bold ${
                        cls === "Normal"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-sky-500/15 text-sky-300"
                      }`}
                    >
                      {cls}
                    </span>
                    <span className="telemetry-num text-[11px] text-slate-400">
                      n={support}
                    </span>
                  </div>
                  <p
                    className="mt-1.5 truncate text-[11px] text-slate-400"
                    title={FAULT_CLASS_LABELS[cls]}
                  >
                    {FAULT_CLASS_LABELS[cls]}
                  </p>
                  <div className="telemetry-num mt-2.5 space-y-1 border-t border-slate-800 pt-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Precision:</span>
                      <span className="text-slate-200">
                        %{(precision * 100).toFixed(1)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Recall:</span>
                      <span className="text-slate-200">
                        %{(recall * 100).toFixed(1)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span className="text-slate-400">F1:</span>
                      <span
                        className={
                          f1 >= 0.85
                            ? "text-emerald-300"
                            : f1 > 0
                              ? "text-amber-300"
                              : "text-slate-400"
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

      {/* 4. Karmaşıklık Matrisleri (İkili 2x2 & Çok Sınıflı 5x5 Isı Haritası) */}
      <section
        aria-label="Karmaşıklık Matrisleri"
        className="grid grid-cols-1 gap-5 xl:grid-cols-12"
      >
        {/* Sol (5/12): İkili 2x2 Karmaşıklık Matrisi */}
        <div className="scada-panel space-y-4 p-4 sm:p-5 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Grid3X3 className="h-4 w-4 text-sky-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  İkili Arıza Karmaşıklık Matrisi (2×2)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Satır: Gerçek Sınıf / Sütun: Tahmin Edilen Sınıf
                </p>
              </div>
            </div>

            <div className="inline-flex rounded-lg border border-slate-800 bg-[#0B1120] p-1">
              <button
                type="button"
                onClick={() => setBinaryMatrixMode("optimal")}
                className={`telemetry-num rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  binaryMatrixMode === "optimal"
                    ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-500/45"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                @0.09 Optimal
              </button>
              <button
                type="button"
                onClick={() => setBinaryMatrixMode("default_050")}
                className={`telemetry-num rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  binaryMatrixMode === "default_050"
                    ? "bg-amber-500/20 text-amber-200 ring-1 ring-inset ring-amber-500/45"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                @0.50 Standart
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-2 text-center text-xs">
              <thead>
                <tr className="text-[11px] font-semibold text-slate-400">
                  <th className="p-1 text-left">Gerçek \ Tahmin</th>
                  <th className="p-1">Normal</th>
                  <th className="p-1">Arıza (Failure)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th className="p-1 text-left font-semibold text-slate-300">
                    Normal
                  </th>
                  <td className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 p-3">
                    <p className="text-[10px] font-semibold text-emerald-300">
                      TN (Doğru Normal)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-bold text-slate-100">
                      {cm2[0]?.[0] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-emerald-200/80">
                      %{safeRowPct(cm2[0]?.[0] ?? 0, binRow0Sum).toFixed(1)}
                    </p>
                  </td>
                  <td className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3">
                    <p className="text-[10px] font-semibold text-amber-300">
                      FP (Yanlış Alarm)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-bold text-amber-200">
                      {cm2[0]?.[1] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-amber-200/80">
                      %{safeRowPct(cm2[0]?.[1] ?? 0, binRow0Sum).toFixed(1)}
                    </p>
                  </td>
                </tr>
                <tr>
                  <th className="p-1 text-left font-semibold text-slate-300">
                    Arıza
                  </th>
                  <td className="rounded-lg border border-red-500/50 bg-red-500/20 p-3 shadow-[0_0_16px_rgba(239,68,68,0.12)]">
                    <p className="text-[10px] font-bold text-red-300">
                      FN (Kaçırılan Arıza!)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-bold text-red-200">
                      {cm2[1]?.[0] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-red-200/90">
                      %{safeRowPct(cm2[1]?.[0] ?? 0, binRow1Sum).toFixed(1)}
                    </p>
                  </td>
                  <td className="rounded-lg border border-emerald-500/45 bg-emerald-500/20 p-3">
                    <p className="text-[10px] font-semibold text-emerald-300">
                      TP (Yakalanan Arıza)
                    </p>
                    <p className="telemetry-num mt-1 text-xl font-bold text-emerald-200">
                      {cm2[1]?.[1] ?? 0}
                    </p>
                    <p className="telemetry-num text-[11px] text-emerald-200/85">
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Grid3X3 className="h-4 w-4 text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  5-Sınıflı Arıza Teşhisi Karmaşıklık Matrisi (5×5)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Satır: Gerçek Sınıf / Sütun: Tahmin Edilen Sınıf (Köşegen:
                  Doğru Tahmin)
                </p>
              </div>
            </div>
            <span className="telemetry-num rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              Test Doğruluk: %{(mcTest.accuracy * 100).toFixed(2)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] border-separate border-spacing-1.5 text-center text-xs">
              <thead>
                <tr className="text-[11px] font-semibold text-slate-400">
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
                        <th className="telemetry-num p-1.5 text-left font-bold text-slate-200">
                          {rowLabel}
                        </th>
                        {confusion_matrices.multiclass_5.labels.map(
                          (colLabel, colIdx) => {
                            const val = rowValues[colIdx] ?? 0;
                            const pct = safeRowPct(val, rowSum);
                            const isDiag = rowIdx === colIdx;
                            const intensity = Math.min(0.45, (pct / 100) * 0.4 + 0.06);

                            const cellStyle =
                              val === 0
                                ? {
                                    backgroundColor: "rgba(15, 23, 42, 0.55)",
                                    borderColor: "rgba(30, 41, 59, 0.9)",
                                  }
                                : isDiag
                                  ? {
                                      backgroundColor: `rgba(16, 185, 129, ${intensity.toFixed(2)})`,
                                      borderColor: "rgba(16, 185, 129, 0.45)",
                                    }
                                  : {
                                      backgroundColor: `rgba(239, 68, 68, ${intensity.toFixed(2)})`,
                                      borderColor: "rgba(239, 68, 68, 0.45)",
                                    };

                            return (
                              <td
                                key={`${rowLabel}-${colLabel}`}
                                style={cellStyle}
                                className="rounded-md border px-2 py-2.5"
                                title={`Gerçek: ${rowLabel} | Tahmin: ${colLabel} | Adet: ${val} (%${pct.toFixed(1)})`}
                              >
                                <div
                                  className={`telemetry-num text-sm font-bold ${
                                    val === 0
                                      ? "text-slate-600"
                                      : isDiag
                                        ? "text-emerald-200"
                                        : "text-red-200"
                                  }`}
                                >
                                  {val}
                                </div>
                                <div className="telemetry-num text-[10px] text-slate-400">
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
        <div className="flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <BrainCircuit className="h-5 w-5 text-sky-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-100 sm:text-base">
                Global Özellik Önem Sıralaması
              </h3>
              <p className="text-xs text-slate-400">
                Eğitilmiş ağaç modellerinde en yüksek bilgi kazancına sahip
                sensörler ve türetilmiş özellikler
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="Özellik Önemi Motor Seçimi"
            className="inline-flex rounded-lg border border-slate-800 bg-[#0B1120] p-1"
          >
            <button
              type="button"
              onClick={() => setImportanceEngine("nasa")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                importanceEngine === "nasa"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-400/50"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Motor A — NASA RUL (İlk 15)
            </button>
            <button
              type="button"
              onClick={() => setImportanceEngine("ai4i")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                importanceEngine === "ai4i"
                  ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-500/45"
                  : "text-slate-400 hover:text-slate-200"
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
                stroke="#1E293B"
                horizontal={false}
              />
              <XAxis
                type="number"
                tick={{ fill: "#94A3B8", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={{ stroke: "#334155" }}
                tickFormatter={(v: number) => `%${v.toFixed(0)}`}
              />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={220}
                tick={{ fill: "#E2E8F0", fontSize: 11 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: "rgba(148, 163, 184, 0.08)" }}
                content={<ImportanceTooltip />}
              />
              <Bar
                dataKey="importancePct"
                name="Önem Payı (%)"
                fill={importanceEngine === "nasa" ? "#38BDF8" : "#10B981"}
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
