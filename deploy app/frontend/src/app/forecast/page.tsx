"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  TrendingUp, ArrowLeft, Loader2, Download, ChevronDown, ChevronUp,
  FlaskConical, AlertTriangle,
} from "lucide-react";
import { api, type MoleculeCard, type MoleculeForecast, type ForecastResult } from "@/lib/api";
import { FORECAST_SESSION_KEY, type ForecastSession } from "@/lib/forecastSession";
import { exportXlsx, fmtUnits } from "@/lib/forecastExport";
import { CURRENCIES, fmtMoney, fmtPrice, useFxRates, type Currency, type Fx } from "@/lib/currency";
import { ddmmyy } from "@/lib/dates";

const YEAR_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function ForecastPage() {
  const router = useRouter();

  const [session,      setSession]      = useState<ForecastSession | null>(null);
  const [growthRate,   setGrowthRate]   = useState(0.15);
  const [years,        setYears]        = useState(3);
  const [forecastData, setForecastData] = useState<ForecastResult | null>(null);
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState("");
  const [expanded,     setExpanded]     = useState<Set<string>>(new Set());
  const [currency,     setCurrency]     = useState<Currency>("AED");
  const { fx: fxRates, error: fxError } = useFxRates();
  // Backend amounts are AED; a currency without a rate yet shows as AED
  const fx: Fx = currency !== "AED" && fxRates?.rates[currency]
    ? { currency, rate: fxRates.rates[currency]! }
    : { currency: "AED", rate: 1 };

  // Load session from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(FORECAST_SESSION_KEY);
      if (raw) setSession(JSON.parse(raw));
    } catch { /* ignore */ }
  }, []);

  // Run the forecast when the session loads and again whenever years or growth change
  // (debounced so dragging the growth slider doesn't send a request per step)
  useEffect(() => {
    if (!session || session.molecules.length === 0) return;
    const t = setTimeout(() => runForecast(session, growthRate, years), 300);
    return () => clearTimeout(t);
  }, [session, years, growthRate]); // eslint-disable-line react-hooks/exhaustive-deps

  const runForecast = async (s: ForecastSession, gr: number, n: number) => {
    setLoading(true);
    setError("");
    try {
      const data = await api.getForecast(s.molecules.map(m => m.molecule), gr, n);
      setForecastData(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Forecast failed");
    } finally {
      setLoading(false);
    }
  };

  const handleRegenerate = () => {
    if (session) runForecast(session, growthRate, years);
  };

  const toggleExpand = (mol: string) =>
    setExpanded(prev => { const n = new Set(prev); n.has(mol) ? n.delete(mol) : n.add(mol); return n; });

  // ── Empty state ──
  if (!session || session.molecules.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-8">
        <div className="text-center space-y-4">
          <TrendingUp className="w-12 h-12 text-surface-300 mx-auto" />
          <p className="text-surface-600 text-sm">No forecast session found.</p>
          <p className="text-surface-400 text-xs">Go to the Analysis page, shortlist molecules, then click Generate Forecasts.</p>
          <button onClick={() => router.push("/analysis")}
            className="flex items-center gap-2 mx-auto px-4 py-2 rounded-xl bg-pharma-900 text-white text-sm font-medium hover:bg-pharma-800 transition-colors">
            <ArrowLeft className="w-4 h-4" /> Back to Analysis
          </button>
        </div>
      </div>
    );
  }

  const totalMolecules = session.molecules.length;
  const totalMarketValue = session.molecules.reduce((s, m) => s + (m.market_value_aed ?? 0), 0);

  // Years in the results shown (the picker only takes effect on Generate)
  const shownYears = forecastData?.years ?? years;
  const yearIdx = Array.from({ length: shownYears }, (_, i) => i);
  // Per-year columns on each molecule row; past 5 years only Y1, the last year and the total fit
  const rowYears = shownYears <= 5 ? yearIdx : [0, shownYears - 1];

  // Portfolio total over the forecast years
  const totalNY = forecastData
    ? forecastData.forecasts.reduce((s, f) => s + sum(f.summary.revenue), 0)
    : null;

  return (
    <div className="min-h-screen p-8 lg:p-10 space-y-6">

      {/* ── Header ── */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
          <button onClick={() => router.push("/analysis")}
            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-surface-300 text-sm text-surface-600 hover:text-surface-900 hover:bg-surface-100 transition-colors">
            <ArrowLeft className="w-4 h-4" /> Analysis
          </button>
          <div>
            <p className="matthew-eyebrow mb-3">Commercial modelling</p>
            <h1 className="text-2xl font-bold text-surface-900 flex items-center gap-3">
              Financial forecast
            </h1>
            <p className="text-sm text-surface-500 mt-0.5">
              {shownYears === 1 ? "Y1" : `Y1–Y${shownYears}`} projections for {totalMolecules} shortlisted molecule{totalMolecules !== 1 ? "s" : ""}
            </p>
          </div>
        </div>

        {forecastData && (
          <button
            onClick={() => exportXlsx(forecastData.forecasts, fx)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-600 transition-colors"
          >
            <Download className="w-4 h-4" /> Export XLSX
          </button>
        )}
      </div>

      {/* ── Summary stats ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-surface-200 px-4 py-3">
          <p className="text-[10px] text-surface-500 uppercase tracking-wider">Molecules</p>
          <p className="text-2xl font-bold text-surface-900">{totalMolecules}</p>
        </div>
        <div className="bg-white rounded-xl border border-surface-200 px-4 py-3">
          <p className="text-[10px] text-surface-500 uppercase tracking-wider">Total Market Value</p>
          <p className="text-lg font-bold text-pharma-900">{fmtMoney(totalMarketValue, fx)}</p>
        </div>
        <div className="bg-white rounded-xl border border-surface-200 px-4 py-3">
          <p className="text-[10px] text-surface-500 uppercase tracking-wider">Growth Rate</p>
          <p className="text-2xl font-bold text-surface-900">{Math.round((forecastData?.growth_rate ?? growthRate) * 100)}%</p>
        </div>
        <div className="bg-white rounded-xl border border-surface-200 px-4 py-3">
          <p className="text-[10px] text-surface-500 uppercase tracking-wider">Total {shownYears}Y Revenue</p>
          <p className="text-lg font-bold text-emerald-700">{totalNY != null ? fmtMoney(totalNY, fx) : "—"}</p>
        </div>
      </div>

      {/* ── Molecule cards grouped by ATC1 ── */}
      <div className="space-y-3">
        {Object.entries(session.molecules_by_atc1).map(([atc1, names]) => {
          const cards = session.molecules.filter(m =>
            names.some(n => n.toUpperCase() === m.molecule.toUpperCase())
          );
          if (!cards.length) return null;
          const groupValue = cards.reduce((s, m) => s + (m.market_value_aed ?? 0), 0);
          const atcCode = atc1.split(" ")[0];
          const atcName = atc1.split(" ").slice(1).join(" ") || atc1;
          return (
            <div key={atc1} className="bg-white rounded-xl border border-surface-200 p-4">
              <div className="flex items-center gap-3 mb-3">
                <span className="px-2.5 py-1 text-xs font-semibold bg-pharma-50 text-pharma-900 border border-pharma-200 rounded-xl">{atcCode}</span>
                <span className="text-sm font-medium text-surface-800 flex-1">{atcName}</span>
                {groupValue > 0 && (
                  <span className="text-xs font-semibold text-pharma-900">{fmtMoney(groupValue, fx)}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {cards.map(m => (
                  <div key={m.molecule} className="flex items-center gap-1.5 px-3 py-1.5 bg-pharma-50 border border-pharma-200 rounded-xl">
                    <FlaskConical className="w-3.5 h-3.5 text-pharma-900" />
                    <span className="text-xs font-medium text-pharma-900">{m.molecule}</span>
                    {m.market_value_aed != null && m.market_value_aed > 0 && (
                      <span className="text-[10px] text-pharma-700/60">· {fmtMoney(m.market_value_aed, fx)}</span>
                    )}
                    {m.value_cagr_pct != null && (
                      <span className={`text-[10px] font-semibold ${m.value_cagr_pct >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                        {m.value_cagr_pct >= 0 ? "+" : ""}{m.value_cagr_pct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        {/* Ungrouped molecules */}
        {(() => {
          const grouped = new Set(
            Object.values(session.molecules_by_atc1).flat().map(n => n.toUpperCase())
          );
          const ungrouped = session.molecules.filter(m => !grouped.has(m.molecule.toUpperCase()));
          if (!ungrouped.length) return null;
          return (
            <div className="bg-white rounded-xl border border-surface-200 p-4">
              <div className="flex items-center gap-3 mb-3">
                <span className="px-2.5 py-1 text-xs font-semibold bg-surface-100 text-surface-500 border border-surface-200 rounded-xl">?</span>
                <span className="text-sm font-medium text-surface-600">No ATC classification</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {ungrouped.map(m => (
                  <div key={m.molecule} className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-50 border border-surface-200 rounded-xl">
                    <FlaskConical className="w-3.5 h-3.5 text-surface-500" />
                    <span className="text-xs font-medium text-surface-700">{m.molecule}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>

      {/* ── Years + growth rate + generate ── */}
      <div className="flex flex-wrap items-center gap-6 p-5 bg-white rounded-xl border border-surface-200">
        <div>
          <p className="block text-xs font-medium text-surface-600 mb-2">Forecast years</p>
          <div role="radiogroup" aria-label="Forecast years" className="flex rounded-xl border border-surface-300 overflow-hidden">
            {YEAR_OPTIONS.map(n => (
              <button
                key={n}
                role="radio"
                aria-checked={years === n}
                onClick={() => setYears(n)}
                className={`w-8 py-1.5 text-xs font-semibold transition-colors ${
                  years === n ? "bg-pharma-900 text-white" : "bg-white text-surface-600 hover:bg-surface-100"
                } ${n > 1 ? "border-l border-surface-200" : ""}`}
              >
                {n}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-surface-400 mt-1">{years === 1 ? "Year 1 only" : `Y1 → Y${years}`}</p>
        </div>
        <div className="flex-1 min-w-[240px]">
          <label className="block text-xs font-medium text-surface-600 mb-2">
            Growth Rate (each year after Y1)
          </label>
          <div className="flex items-center gap-4">
            <input
              type="range" min={5} max={30} step={5}
              value={Math.round(growthRate * 100)}
              onChange={e => setGrowthRate(Number(e.target.value) / 100)}
              className="flex-1 accent-pharma-900"
            />
            <span className="text-lg font-bold text-pharma-900 w-12 text-right">
              {Math.round(growthRate * 100)}%
            </span>
          </div>
          <div className="flex justify-between text-[10px] text-surface-400 mt-1 px-0.5">
            {[5, 10, 15, 20, 25, 30].map(v => <span key={v}>{v}%</span>)}
          </div>
        </div>
        <div className="shrink-0">
          <p className="block text-xs font-medium text-surface-600 mb-2">Currency</p>
          <div role="radiogroup" aria-label="Currency" className="flex rounded-xl border border-surface-300 overflow-hidden">
            {CURRENCIES.map(c => {
              const available = c === "AED" || !!fxRates?.rates[c];
              return (
                <button key={c} role="radio" aria-checked={currency === c}
                  onClick={() => setCurrency(c)} disabled={!available}
                  title={available ? undefined : fxError || (fxRates ? "No live rate right now" : "Loading rates…")}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                    fx.currency === c ? "bg-pharma-900 text-white" : "bg-white text-surface-600 hover:bg-surface-100"
                  } ${c !== CURRENCIES[0] ? "border-l border-surface-200" : ""}`}>
                  {c}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-surface-400 mt-1">
            {fx.currency === "AED"
              ? (fxRates?.updated ? `Live rates of ${ddmmyy(fxRates.updated)}` : fxError ? "Live rates unavailable" : "\u00a0")
              : `1 AED = ${fx.rate.toFixed(4)} ${fx.currency}${fxRates?.updated ? ` · ${ddmmyy(fxRates.updated)}` : " · AED peg"}${fxRates?.stale ? " (last known)" : ""}`}
          </p>
        </div>
        <button
          onClick={handleRegenerate}
          disabled={loading}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-pharma-900 text-white text-sm font-medium hover:bg-pharma-800 disabled:opacity-60 transition-colors shrink-0"
        >
          {loading
            ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating...</>
            : <><TrendingUp className="w-4 h-4" /> Generate Forecast</>
          }
        </button>
      </div>

      {/* ── Error ── */}
      {error && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* ── Loading skeleton ── */}
      {loading && !forecastData && (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-16 rounded-xl bg-surface-100 animate-pulse" />
          ))}
        </div>
      )}

      {/* ── Results ── */}
      {forecastData && forecastData.forecasts.length > 0 && (
        <div className="space-y-4">

          {/* One summary card per forecast year */}
          <div className={`grid gap-3 ${shownYears <= 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"}`}>
            {yearIdx.map(i => {
              const totalRev   = forecastData.forecasts.reduce((s, f) => s + (f.summary.revenue[i] ?? 0), 0);
              const totalUnits = forecastData.forecasts.reduce((s, f) => s + (f.summary.units[i] ?? 0), 0);
              return (
                <div key={i} className="bg-white rounded-xl border border-surface-200 p-4 text-center">
                  <p className="text-[10px] text-surface-500 uppercase tracking-wider mb-2">Year {i + 1}</p>
                  <p className="text-xl font-bold text-pharma-900">{fmtMoney(totalRev, fx)}</p>
                  <p className="text-xs text-surface-400 mt-0.5">{fmtUnits(totalUnits)} units</p>
                </div>
              );
            })}
          </div>

          {/* Per-molecule expandable rows */}
          <div className="bg-white rounded-xl border border-surface-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-surface-200 bg-surface-50">
              <p className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Molecule Breakdown — {forecastData.forecasts.length} molecule{forecastData.forecasts.length !== 1 ? "s" : ""}
              </p>
            </div>

            {forecastData.forecasts.map((fc, idx) => {
              const isExpanded = expanded.has(fc.molecule);
              const molTotal = sum(fc.summary.revenue);
              return (
                <div key={fc.molecule} className={idx > 0 ? "border-t border-surface-200" : ""}>
                  {/* Summary row */}
                  <button
                    onClick={() => toggleExpand(fc.molecule)}
                    className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-surface-50 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-surface-900">{fc.molecule}</span>
                        <span className="text-[10px] bg-surface-100 text-surface-500 border border-surface-200 px-1.5 py-0.5 rounded-full">
                          {fc.product}
                        </span>
                        <span className="text-[10px] bg-pharma-50 text-pharma-800 border border-pharma-200 px-1.5 py-0.5 rounded-full">
                          {fc.competitors} competitor{fc.competitors !== 1 ? "s" : ""} · {fc.penetration_pct}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-5 shrink-0">
                      {rowYears.map(i => (
                        <div key={i} className="text-right hidden sm:block">
                          <p className="text-[10px] text-surface-500">Y{i + 1}</p>
                          <p className="text-sm font-bold text-surface-800">{fmtMoney(fc.summary.revenue[i] ?? 0, fx)}</p>
                        </div>
                      ))}
                      <div className="text-right">
                        <p className="text-[10px] text-surface-500">{shownYears}Y Total</p>
                        <p className="text-sm font-bold text-emerald-700">{fmtMoney(molTotal, fx)}</p>
                      </div>
                      {isExpanded
                        ? <ChevronUp className="w-4 h-4 text-surface-400" />
                        : <ChevronDown className="w-4 h-4 text-surface-400" />
                      }
                    </div>
                  </button>

                  {/* Pack-level table */}
                  {isExpanded && (
                    <div className="border-t border-surface-100 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-surface-50">
                          <tr>
                            {[
                              "Manufacturer", "Pack", `Retail (${fx.currency})`, `CIF (${fx.currency})`, "Share of packs", "Market total units",
                              ...yearIdx.map(i => `Y${i + 1} Units`),
                              ...yearIdx.map(i => `Y${i + 1} Rev`),
                            ].map(h => (
                              <th key={h} className="px-3 py-2 text-left text-[10px] font-semibold text-surface-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-100">
                          {fc.packs.map((p, i) => (
                            <tr key={i} className="hover:bg-surface-50 transition-colors">
                              <td className="px-3 py-2 text-surface-700 font-medium whitespace-nowrap">{p.manufacturer}</td>
                              <td className="px-3 py-2 text-surface-600 whitespace-nowrap">{p.pack}</td>
                              <td className="px-3 py-2 text-surface-700 text-right">{fmtPrice(p.retail_price, fx)}</td>
                              <td className="px-3 py-2 text-surface-700 text-right">{fmtPrice(p.cif_price, fx)}</td>
                              <td className="px-3 py-2 text-surface-600 text-right">{(p.pack_share * 100).toFixed(1)}%</td>
                              <td className="px-3 py-2 text-surface-600 text-right whitespace-nowrap">{fmtUnits(fc.total_market_units * p.pack_share)}</td>
                              {p.units.map((u, j) => (
                                <td key={`u${j}`} className="px-3 py-2 text-surface-700 text-right whitespace-nowrap">{fmtUnits(u)}</td>
                              ))}
                              {p.revenue.map((r, j) => (
                                <td key={`r${j}`} className="px-3 py-2 text-emerald-700 font-semibold text-right whitespace-nowrap">{fmtMoney(r, fx)}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Errors */}
          {forecastData.errors.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-700 space-y-1">
              <p className="font-semibold flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5" />
                {forecastData.errors.length} molecule{forecastData.errors.length !== 1 ? "s" : ""} could not be forecasted:
              </p>
              {forecastData.errors.map(e => <p key={e.molecule} className="pl-5">{e.molecule}: {e.error}</p>)}
            </div>
          )}

          {/* Bottom export button */}
          <div className="flex justify-end">
            <button
              onClick={() => exportXlsx(forecastData.forecasts, fx)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-600 transition-colors"
            >
              <Download className="w-4 h-4" /> Export XLSX
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
