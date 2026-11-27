import type { MoleculeForecast } from "@/lib/api";
import { AED_FX, type Fx } from "@/lib/currency";
import { ddmmyy } from "@/lib/dates";

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function fmtAed(v: number) {
  if (v >= 1_000_000_000) return `AED ${(v / 1_000_000_000).toFixed(1)}B`;
  if (v >= 1_000_000)     return `AED ${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000)         return `AED ${(v / 1_000).toFixed(0)}K`;
  return `AED ${v.toFixed(0)}`;
}

export function fmtUnits(v: number) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000)     return `${(v / 1_000).toFixed(1)}K`;
  return Math.round(v).toLocaleString();
}

// ─── XLSX export ──────────────────────────────────────────────────────────────
/** Applies an Excel number format to every data cell of the columns named in `fmts`. */
function applyFmts(ws: Record<string, any>, rows: Record<string, unknown>[], fmts: Record<string, string>, XLSX: any) {
  const headers = Object.keys(rows[0] ?? {});
  for (const [header, fmt] of Object.entries(fmts)) {
    const col = headers.indexOf(header);
    if (col < 0) continue;
    for (let row = 1; row <= rows.length; row++) {
      const addr = XLSX.utils.encode_cell({ r: row, c: col });
      if (ws[addr]) ws[addr].z = fmt;
    }
  }
}

/** The two-sheet forecast workbook ("Forecast" pack detail + "Summary"), money in `fx.currency`. */
async function forecastWorkbook(forecasts: MoleculeForecast[], growthRate: number, fx: Fx, ratesDate?: string | null) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const c = fx.currency;
  const money = (aed: number) => Math.round(aed * fx.rate);
  const price = (aed: number) => parseFloat((aed * fx.rate).toFixed(2));

  // Sheet 1 — Pack detail
  const packRows = forecasts.flatMap(f => {
    const topMfr = [...f.packs].sort((a, b) => b.pack_share - a.pack_share)[0]?.manufacturer ?? "";
    return f.packs.map(p => ({
      "MOLECULE":                f.molecule,
      "TOP PRODUCT":             f.product,
      "TOP MANUFACTURER":        topMfr,
      "TOTAL MKT UNITS":         Math.round(f.total_market_units),
      [`TOTAL MKT VALUE (${c})`]: money(f.total_market_value),
      "MANUFACTURER":            p.manufacturer,
      "PACK":                    p.pack,
      [`RETAIL (${c})`]:         price(p.retail_price),
      [`CIF (${c})`]:            price(p.cif_price),
      "SHARE OF PACKS (%)":      parseFloat((p.pack_share * 100).toFixed(1)),
      "MARKET TOTAL UNITS":      Math.round(f.total_market_units),
      "Y1 UNITS":                Math.round(p.y1_units),
      "Y2 UNITS":                Math.round(p.y2_units),
      "Y3 UNITS":                Math.round(p.y3_units),
      [`Y1 REV (${c})`]:         money(p.y1_revenue),
      [`Y2 REV (${c})`]:         money(p.y2_revenue),
      [`Y3 REV (${c})`]:         money(p.y3_revenue),
    }));
  });
  const packWs = XLSX.utils.json_to_sheet(packRows);
  applyFmts(packWs, packRows, {
    "TOTAL MKT UNITS": '#,##0', [`TOTAL MKT VALUE (${c})`]: '#,##0',
    [`RETAIL (${c})`]: '#,##0.00', [`CIF (${c})`]: '#,##0.00',
    "SHARE OF PACKS (%)": '0.0"%"', "MARKET TOTAL UNITS": '#,##0',
    "Y1 UNITS": '#,##0', "Y2 UNITS": '#,##0', "Y3 UNITS": '#,##0',
    [`Y1 REV (${c})`]: '#,##0', [`Y2 REV (${c})`]: '#,##0', [`Y3 REV (${c})`]: '#,##0',
  }, XLSX);
  XLSX.utils.book_append_sheet(wb, packWs, "Forecast");

  // Sheet 2 — Molecule summary
  const summaryRows = forecasts.map(f => ({
    "MOLECULE":                   f.molecule,
    "TOP PRODUCT":                f.product,
    "YEAR":                       f.analysis_year,
    "COMPETITORS":                f.competitors,
    "PENETRATION (%)":            parseFloat(f.penetration_pct.replace("%", "")),
    "GROWTH RATE (%)":            Math.round(growthRate * 100),
    [`MARKET VALUE (${c})`]:      money(f.total_market_value),
    "Y1 UNITS":                   Math.round(f.summary.total_y1_units),
    "Y2 UNITS":                   Math.round(f.summary.total_y2_units),
    "Y3 UNITS":                   Math.round(f.summary.total_y3_units),
    [`Y1 REV (${c})`]:            money(f.summary.total_y1_revenue),
    [`Y2 REV (${c})`]:            money(f.summary.total_y2_revenue),
    [`Y3 REV (${c})`]:            money(f.summary.total_y3_revenue),
    [`3Y TOTAL (${c})`]:          money(f.summary.total_y1_revenue + f.summary.total_y2_revenue + f.summary.total_y3_revenue),
    ...(c === "AED" ? {} : {
      [`RATE (1 AED = ${c})`]:    fx.rate,
      "RATE DATE":                ratesDate ? ddmmyy(ratesDate) : "",
    }),
  }));
  const summaryWs = XLSX.utils.json_to_sheet(summaryRows);
  applyFmts(summaryWs, summaryRows, {
    "PENETRATION (%)": '0.0"%"', "GROWTH RATE (%)": '0"%"',
    [`MARKET VALUE (${c})`]: '#,##0',
    "Y1 UNITS": '#,##0', "Y2 UNITS": '#,##0', "Y3 UNITS": '#,##0',
    [`Y1 REV (${c})`]: '#,##0', [`Y2 REV (${c})`]: '#,##0', [`Y3 REV (${c})`]: '#,##0', [`3Y TOTAL (${c})`]: '#,##0',
    [`RATE (1 AED = ${c})`]: '0.000000',
  }, XLSX);
  XLSX.utils.book_append_sheet(wb, summaryWs, "Summary");
  return { XLSX, wb };
}

export function forecastFileName(forecasts: MoleculeForecast[]) {
  const what = forecasts.length === 1 ? forecasts[0].molecule.replace(/[^A-Za-z0-9]+/g, "_") : "Forecast";
  return `COMIX_${what}_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

/** Download the forecast as XLSX. */
export async function exportXlsx(forecasts: MoleculeForecast[], growthRate: number, fx: Fx = AED_FX, ratesDate?: string | null) {
  const { XLSX, wb } = await forecastWorkbook(forecasts, growthRate, fx, ratesDate);
  XLSX.writeFile(wb, forecastFileName(forecasts));
}

/** The same XLSX as a File, e.g. to attach to a deal. */
export async function forecastXlsxFile(forecasts: MoleculeForecast[], growthRate: number): Promise<File> {
  const { XLSX, wb } = await forecastWorkbook(forecasts, growthRate, AED_FX);
  const data = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  return new File([data], forecastFileName(forecasts),
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

