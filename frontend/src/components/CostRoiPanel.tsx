import {
  AlertCircle,
  DollarSign,
  Loader2,
  PiggyBank,
  Scale,
  Target,
  TrendingDown,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { postCostSimulation } from "../services/api";
import type { CostCurvePoint, CostSimulationResponse } from "../types/api";

const COST_SCENARIOS: readonly {
  id: string;
  label: string;
  fnCost: number;
  fpCost: number;
}[] = [
  { id: "default", label: "Varsayılan (50K / 1.5K)", fnCost: 50000, fpCost: 1500 },
  {
    id: "high_downtime",
    label: "Yüksek Duruş Maliyeti (100K / 500)",
    fnCost: 100000,
    fpCost: 500,
  },
  {
    id: "balanced",
    label: "Dengeli Operasyon (15K / 3K)",
    fnCost: 15000,
    fpCost: 3000,
  },
];

const AXIS_TICK_STYLE = {
  fill: "var(--text-secondary)",
  fontSize: 11,
  fontFamily: "var(--font-mono)",
};

function formatNumberTr(value: number): string {
  return Math.round(value).toLocaleString("tr-TR");
}

function formatAxisCost(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(0)}K`;
  }
  return String(Math.round(value));
}

interface CostTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CostCurvePoint }>;
}

function CostCurveTooltip({ active, payload }: CostTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const pt = payload[0].payload;

  return (
    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-primary)]">
      <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-1.5">
        <span className="font-medium text-[var(--text-secondary)]">
          Karar Eşiği
        </span>
        <span className="telemetry-num font-semibold text-[var(--accent)]">
          {pt.threshold.toFixed(2)}
        </span>
      </div>

      <div className="mt-2 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--text-secondary)]">Toplam Maliyet:</span>
          <span className="telemetry-num font-semibold text-[var(--text-primary)]">
            ₺{formatNumberTr(pt.total_cost)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-1 text-[11px]">
          <span className="telemetry-num text-[var(--status-critical)]">
            FN: {pt.fn}
          </span>
          <span className="telemetry-num text-[var(--status-warning)]">
            FP: {pt.fp}
          </span>
          <span className="telemetry-num text-[var(--status-healthy)]">
            TP: {pt.tp}
          </span>
          <span className="telemetry-num text-[var(--text-secondary)]">
            TN: {pt.tn}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-1.5 text-[11px]">
          <span className="telemetry-num text-[var(--text-secondary)]">
            Recall: %{(pt.recall * 100).toFixed(1)}
          </span>
          <span className="telemetry-num text-[var(--text-secondary)]">
            Prec: %{(pt.precision * 100).toFixed(1)}
          </span>
          <span className="telemetry-num text-[var(--accent)]">
            F1: %{(pt.f1 * 100).toFixed(1)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function CostRoiPanel() {
  const [fnInput, setFnInput] = useState<string>("50000");
  const [fpInput, setFpInput] = useState<string>("1500");

  const [result, setResult] = useState<CostSimulationResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef<number>(0);
  const isFirstRunRef = useRef<boolean>(true);

  const parsed = useMemo(() => {
    const fnTrim = fnInput.trim();
    const fpTrim = fpInput.trim();
    const fnVal = fnTrim === "" ? Number.NaN : Number(fnTrim);
    const fpVal = fpTrim === "" ? Number.NaN : Number(fpTrim);

    let validationError: string | null = null;
    if (!Number.isFinite(fnVal) || fnVal <= 0 || fnVal > 1e9) {
      validationError =
        "Kaçırılan Arıza Maliyeti (FN) 0'dan büyük ve 1.000.000.000'dan küçük geçerli bir sayı olmalıdır.";
    } else if (!Number.isFinite(fpVal) || fpVal < 0 || fpVal > 1e9) {
      validationError =
        "Yanlış Alarm Maliyeti (FP) 0 veya pozitif geçerli bir sayı olmalıdır.";
    }

    return {
      fnCost: fnVal,
      fpCost: fpVal,
      validationError,
    };
  }, [fnInput, fpInput]);

  useEffect(() => {
    if (parsed.validationError !== null) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const delayMs = isFirstRunRef.current ? 0 : 250;
    isFirstRunRef.current = false;

    const timerId = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await postCostSimulation(
          {
            fn_cost: parsed.fnCost,
            fp_cost: parsed.fpCost,
          },
          controller.signal
        );
        if (requestSeqRef.current === seq) {
          setResult(response);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (requestSeqRef.current === seq) {
          setError(
            err instanceof Error
              ? err.message
              : "Maliyet simülasyonu hesaplanamadı."
          );
        }
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [parsed.fnCost, parsed.fpCost, parsed.validationError]);

  const fnSliderVal = Number.isFinite(parsed.fnCost)
    ? Math.max(1000, Math.min(500000, parsed.fnCost))
    : 50000;
  const fpSliderVal = Number.isFinite(parsed.fpCost)
    ? Math.max(0, Math.min(50000, parsed.fpCost))
    : 1500;

  return (
    <section
      aria-label="Dinamik Maliyet ve ROI Optimizasyonu"
      className="scada-panel space-y-5 p-4 sm:p-6"
    >
      {/* Üst Başlık ve Hızlı Senaryo Butonları */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <PiggyBank className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                Maliyet Duyarlı Karar Eşiği &amp; ROI Simülatörü
              </h2>
              {loading && (
                <span className="inline-flex items-center gap-1 text-xs text-[var(--accent)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Güncelleniyor...
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              AI4I 2020 doğrulama olasılıkları (n=1500) üzerinde FN/FP
              maliyetlerinize göre 0.05–0.95 aralığında (91 nokta) optimal eşik
              ve tasarruf hesabı (
              <span className="telemetry-num">POST /api/v1/cost-simulation</span>
              ).
            </p>
          </div>
        </div>

        {/* Hızlı Senaryolar */}
        <div className="flex flex-wrap gap-1.5">
          {COST_SCENARIOS.map((sc) => {
            const active =
              parsed.fnCost === sc.fnCost && parsed.fpCost === sc.fpCost;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  setFnInput(String(sc.fnCost));
                  setFpInput(String(sc.fpCost));
                }}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* FN & FP Maliyet Girdileri */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* FN Maliyeti */}
        <div className="scada-inset p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="cost-fn-input"
              className="text-xs font-medium text-[var(--text-primary)]"
            >
              Kaçırılan Arıza Maliyeti (FN — Plansız Duruş)
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[var(--text-secondary)]">₺</span>
              <input
                id="cost-fn-input"
                type="number"
                min={1}
                max={1000000000}
                step={500}
                value={fnInput}
                onChange={(e) => setFnInput(e.target.value)}
                className="scada-input telemetry-num w-32 bg-[var(--bg-surface)] px-2.5 py-1 text-right text-xs font-semibold text-[var(--status-critical)]"
              />
            </div>
          </div>
          <input
            aria-label="Kaçırılan Arıza Maliyeti Sürgüsü"
            type="range"
            min={1000}
            max={500000}
            step={1000}
            value={fnSliderVal}
            onChange={(e) => setFnInput(e.target.value)}
            className="mt-3 h-1.5 w-full cursor-pointer accent-[var(--status-critical)]"
          />
          <div className="telemetry-num mt-1 flex justify-between text-[10px] text-[var(--text-secondary)]">
            <span>₺1.000</span>
            <span>₺250.000</span>
            <span>₺500.000</span>
          </div>
        </div>

        {/* FP Maliyeti */}
        <div className="scada-inset p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="cost-fp-input"
              className="text-xs font-medium text-[var(--text-primary)]"
            >
              Yanlış Alarm / Gereksiz Bakım Maliyeti (FP)
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-[var(--text-secondary)]">₺</span>
              <input
                id="cost-fp-input"
                type="number"
                min={0}
                max={1000000000}
                step={100}
                value={fpInput}
                onChange={(e) => setFpInput(e.target.value)}
                className="scada-input telemetry-num w-32 bg-[var(--bg-surface)] px-2.5 py-1 text-right text-xs font-semibold text-[var(--status-warning)]"
              />
            </div>
          </div>
          <input
            aria-label="Yanlış Alarm Maliyeti Sürgüsü"
            type="range"
            min={0}
            max={50000}
            step={250}
            value={fpSliderVal}
            onChange={(e) => setFpInput(e.target.value)}
            className="mt-3 h-1.5 w-full cursor-pointer accent-[var(--status-warning)]"
          />
          <div className="telemetry-num mt-1 flex justify-between text-[10px] text-[var(--text-secondary)]">
            <span>₺0</span>
            <span>₺25.000</span>
            <span>₺50.000</span>
          </div>
        </div>
      </div>

      {/* Doğrulama veya API Hata Uyarısı */}
      {(parsed.validationError || error) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--status-critical)_45%,var(--border-subtle))] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--status-critical)]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{parsed.validationError ?? error}</span>
        </div>
      )}

      {/* 4 Gerçek Maliyet & ROI KPI Kartı */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="scada-inset p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Optimal Karar Eşiği</span>
            <Target className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <p className="telemetry-num mt-2 text-2xl font-semibold text-[var(--text-primary)]">
            {result ? result.optimal_threshold.toFixed(2) : "—"}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            Standart baz eşik:{" "}
            <span className="telemetry-num text-[var(--text-primary)]">
              {result ? result.baseline_threshold.toFixed(2) : "0.50"}
            </span>
          </p>
        </div>

        <div className="scada-inset p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>Optimal Toplam Maliyet</span>
            <TrendingDown className="h-4 w-4 text-[var(--status-healthy)]" />
          </div>
          <p className="telemetry-num mt-2 text-2xl font-semibold text-[var(--text-primary)]">
            {result ? `₺${formatNumberTr(result.optimal_cost)}` : "—"}
          </p>
          <p className="telemetry-num mt-1 text-[11px] text-[var(--text-secondary)]">
            {result
              ? `FN=${result.optimal_fn} · FP=${result.optimal_fp}`
              : "Hesaplama bekleniyor"}
          </p>
        </div>

        <div className="scada-inset p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
            <span>0.50 Standart Maliyeti</span>
            <Scale className="h-4 w-4 text-[var(--status-warning)]" />
          </div>
          <p className="telemetry-num mt-2 text-2xl font-semibold text-[var(--text-primary)]">
            {result ? `₺${formatNumberTr(result.baseline_cost)}` : "—"}
          </p>
          <p className="telemetry-num mt-1 text-[11px] text-[var(--text-secondary)]">
            {result
              ? `FN=${result.baseline_fn} · FP=${result.baseline_fp}`
              : "Hesaplama bekleniyor"}
          </p>
        </div>

        <div className="rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-elevated)] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--status-healthy)]">
            <span>Net Tasarruf / ROI</span>
            <DollarSign className="h-4 w-4" />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="telemetry-num text-2xl font-semibold text-[var(--status-healthy)]">
              {result ? `₺${formatNumberTr(result.savings_amount)}` : "—"}
            </span>
            {result && (
              <span className="telemetry-num rounded-md border border-[color-mix(in_srgb,var(--status-healthy)_40%,var(--border-subtle))] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs font-semibold text-[var(--status-healthy)]">
                %{result.savings_pct.toFixed(1)}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            0.50 standart eşiğe kıyasla doğrulama tasarrufu
          </p>
        </div>
      </div>

      {/* 91 Noktalı Recharts Maliyet Eğrisi */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Karar Eşiği (0.05 – 0.95) vs Toplam Maliyet Eğrisi
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              {result
                ? `${result.curve.length} gerçek eşik noktası`
                : "Veri bekleniyor"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <span className="telemetry-num inline-flex items-center gap-1.5 text-[var(--status-healthy)]">
              <span className="h-0.5 w-4 border-t-2 border-dashed border-[var(--status-healthy)]" />
              Optimal ({result ? result.optimal_threshold.toFixed(2) : "—"})
            </span>
            <span className="telemetry-num inline-flex items-center gap-1.5 text-[var(--status-warning)]">
              <span className="h-0.5 w-4 border-t-2 border-dashed border-[var(--status-warning)]" />
              Standart ({result ? result.baseline_threshold.toFixed(2) : "0.50"})
            </span>
          </div>
        </div>

        {result && result.curve.length > 0 ? (
          <div className="mt-4 h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={result.curve}
                margin={{ top: 14, right: 20, left: 6, bottom: 8 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border-subtle)"
                />
                <XAxis
                  dataKey="threshold"
                  type="number"
                  domain={[0.05, 0.95]}
                  tickCount={10}
                  tick={AXIS_TICK_STYLE}
                  axisLine={{ stroke: "var(--border-subtle)" }}
                  tickLine={{ stroke: "var(--border-subtle)" }}
                  tickFormatter={(v: number) => v.toFixed(2)}
                />
                <YAxis
                  tick={AXIS_TICK_STYLE}
                  axisLine={{ stroke: "var(--border-subtle)" }}
                  tickLine={{ stroke: "var(--border-subtle)" }}
                  width={58}
                  tickFormatter={formatAxisCost}
                />
                <Tooltip content={<CostCurveTooltip />} />
                <ReferenceLine
                  x={result.optimal_threshold}
                  stroke="var(--status-healthy)"
                  strokeDasharray="4 4"
                  strokeWidth={1.8}
                  label={{
                    value: `Optimal (${result.optimal_threshold.toFixed(2)})`,
                    position: "insideTopRight",
                    fill: "var(--status-healthy)",
                    fontSize: 11,
                    fontFamily: "var(--font-mono)",
                  }}
                />
                <ReferenceLine
                  x={result.baseline_threshold}
                  stroke="var(--status-warning)"
                  strokeDasharray="4 4"
                  strokeWidth={1.6}
                  label={{
                    value: `Standart (${result.baseline_threshold.toFixed(2)})`,
                    position: "insideTopLeft",
                    fill: "var(--status-warning)",
                    fontSize: 11,
                    fontFamily: "var(--font-mono)",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="total_cost"
                  name="Toplam Maliyet"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  fill="var(--accent)"
                  fillOpacity={0.08}
                  dot={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="mt-4 flex h-64 items-center justify-center rounded-md border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
            Maliyet eğrisi hesaplanıyor...
          </div>
        )}
      </div>

      {/* @0.50 Standart vs @Optimal Kıyaslama Mini Tablosu */}
      {result && (
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-secondary)]">
                <th className="px-4 py-2.5">Strateji</th>
                <th className="px-4 py-2.5">Eşik</th>
                <th className="px-4 py-2.5">Toplam Maliyet</th>
                <th className="px-4 py-2.5">FN (Kaçırılan)</th>
                <th className="px-4 py-2.5">FP (Yanlış Alarm)</th>
                <th className="px-4 py-2.5">Recall</th>
                <th className="px-4 py-2.5">Precision</th>
                <th className="px-4 py-2.5">F1 Skoru</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              <tr className="bg-[var(--bg-surface)]">
                <td className="px-4 py-2.5 font-medium text-[var(--status-warning)]">
                  @0.50 Standart Eşik
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  {result.baseline_threshold.toFixed(2)}
                </td>
                <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--text-primary)]">
                  ₺{formatNumberTr(result.baseline_cost)}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--status-critical)]">
                  {result.baseline_fn}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--status-warning)]">
                  {result.baseline_fp}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  %{(result.baseline_recall * 100).toFixed(1)}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  %{(result.baseline_precision * 100).toFixed(1)}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  %{(result.baseline_f1 * 100).toFixed(1)}
                </td>
              </tr>
              <tr
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--status-healthy) 7%, var(--bg-surface))",
                }}
              >
                <td className="px-4 py-2.5 font-semibold text-[var(--status-healthy)]">
                  @Optimal Maliyet Eşiği
                </td>
                <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--status-healthy)]">
                  {result.optimal_threshold.toFixed(2)}
                </td>
                <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--status-healthy)]">
                  ₺{formatNumberTr(result.optimal_cost)}
                </td>
                <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--status-healthy)]">
                  {result.optimal_fn}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--status-warning)]">
                  {result.optimal_fp}
                </td>
                <td className="telemetry-num px-4 py-2.5 font-semibold text-[var(--text-primary)]">
                  %{(result.optimal_recall * 100).toFixed(1)}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  %{(result.optimal_precision * 100).toFixed(1)}
                </td>
                <td className="telemetry-num px-4 py-2.5 text-[var(--text-primary)]">
                  %{(result.optimal_f1 * 100).toFixed(1)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
