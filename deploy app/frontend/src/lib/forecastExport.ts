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
// A client-ready workbook (exceljs, since SheetJS's free build can't write styles):
// navy headers, banded molecules with merged molecule cells, a total row per
// molecule, hard borders, frozen headers, and a method note.

type Cell = import("exceljs").Cell;
type Worksheet = import("exceljs").Worksheet;

const NAVY = "FF1F3864";       // header
const NAVY_LIGHT = "FF2F5597"; // column-group header
const SUBTOTAL = "FFD9E1F2";   // molecule total rows
const BAND = "FFF2F2F2";       // every other molecule
const LINE = "FF595959";       // inner borders
const EDGE = "FF000000";       // table edge / between molecules

const FMT = { units: "#,##0", money: "#,##0", price: "#,##0.00", pct: "0.0%" } as const;

const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

function fill(cell: Cell, argb: string) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
}

/** Thin borders on every cell of the block, medium on its outside edge. */
function boxBorders(ws: Worksheet, top: number, left: number, bottom: number, right: number) {
  for (let r = top; r <= bottom; r++) {
    for (let c = left; c <= right; c++) {
      const thin = { style: "thin" as const, color: { argb: LINE } };
      const thick = { style: "medium" as const, color: { argb: EDGE } };
      ws.getCell(r, c).border = {
        top: r === top ? thick : thin,
        bottom: r === bottom ? thick : thin,
        left: c === left ? thick : thin,
        right: c === right ? thick : thin,
      };
    }
  }
}

/** Title + one-line description above a table (rows 1–2). */
function titleRows(ws: Worksheet, title: string, subtitle: string) {
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: NAVY } };
  ws.getCell(2, 1).value = subtitle;
  ws.getCell(2, 1).font = { italic: true, size: 10, color: { argb: "FF595959" } };
  ws.getRow(1).height = 22;
}

/** A two-level header: column groups (merged) on `row`, column names on `row + 1`. */
function headerRows(ws: Worksheet, row: number, groups: { label: string; cols: string[] }[]) {
  let col = 1;
  for (const g of groups) {
    const first = col, last = col + g.cols.length - 1;
    if (last > first) ws.mergeCells(row, first, row, last);
    const gc = ws.getCell(row, first);
    gc.value = g.label;
    g.cols.forEach((name, i) => {
      const top = ws.getCell(row, first + i);
      fill(top, NAVY_LIGHT);
      top.font = { bold: true, color: { argb: "FFFFFFFF" } };
      top.alignment = { horizontal: "center", vertical: "middle" };
      const h = ws.getCell(row + 1, first + i);
      h.value = name;
      fill(h, NAVY);
      h.font = { bold: true, color: { argb: "FFFFFFFF" } };
      h.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
    col = last + 1;
  }
  ws.getRow(row).height = 20;
  ws.getRow(row + 1).height = 32;
  return col - 1;
}

/** The two-sheet forecast workbook ("Forecast" pack detail + "Summary"), money in `fx.currency`. */
async function forecastWorkbook(forecasts: MoleculeForecast[], growthRate: number, fx: Fx, ratesDate?: string | null) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "COMIX";
  wb.created = new Date();

  const n = forecasts[0]?.summary.revenue.length ?? 3;
  const c = fx.currency;
  const yearNums = Array.from({ length: n }, (_, i) => i + 1);
  const money = (aed: number) => aed * fx.rate;
  const dataYear = forecasts[0]?.analysis_year;
  const subtitle = [
    `${n}-year forecast`,
    `growth ${Math.round(growthRate * 100)}% a year`,
    `values in ${c}`,
    c === "AED" ? null : `1 AED = ${fx.rate.toFixed(4)} ${c}${ratesDate ? ` (rate of ${ddmmyy(ratesDate)})` : ""}`,
    dataYear ? `market data: IQVIA UAE ${dataYear}` : null,
    `prepared ${ddmmyy(new Date().toISOString())}`,
  ].filter(Boolean).join(" · ");

  // ── Sheet 1 — Pack detail ──
  const ws = wb.addWorksheet("Forecast", { views: [{ state: "frozen", xSplit: 1, ySplit: 4, showGridLines: false }] });
  titleRows(ws, "Revenue forecast by pack", subtitle);
  const lastCol = headerRows(ws, 3, [
    { label: "Molecule", cols: ["Molecule", "Top product", "Top manufacturer", "Market units", `Market value (${c})`] },
    { label: "Pack", cols: ["Manufacturer", "Pack", `Retail (${c})`, `CIF (${c})`, "Share of packs", "Market total units"] },
    { label: "Units", cols: yearNums.map(y => `Y${y}`) },
    { label: `Revenue (${c})`, cols: yearNums.map(y => `Y${y}`) },
  ]);
  const unitCol = 12, revCol = 12 + n;
  const fmtByCol: Record<number, string> = {
    4: FMT.units, 5: FMT.money, 8: FMT.price, 9: FMT.price, 10: FMT.pct, 11: FMT.units,
    ...Object.fromEntries(yearNums.map(y => [unitCol + y - 1, FMT.units])),
    ...Object.fromEntries(yearNums.map(y => [revCol + y - 1, FMT.money])),
  };

  let r = 5;
  forecasts.forEach((f, mi) => {
    const topMfr = [...f.packs].sort((a, b) => b.pack_share - a.pack_share)[0]?.manufacturer ?? "";
    const first = r;
    for (const p of f.packs) {
      ws.getRow(r).values = [
        f.molecule, f.product, topMfr, f.total_market_units, money(f.total_market_value),
        p.manufacturer, p.pack, money(p.retail_price), money(p.cif_price), p.pack_share,
        f.total_market_units * p.pack_share,
        ...p.units, ...p.revenue.map(money),
      ];
      r++;
    }
    // Molecule total row
    ws.getRow(r).values = [
      ...Array(6).fill(null), "Total", null, null, sum(f.packs.map(p => p.pack_share)), f.total_market_units,
      ...yearNums.map((_, i) => f.summary.units[i]), ...yearNums.map((_, i) => money(f.summary.revenue[i])),
    ];
    // Molecule-level cells once per molecule, merged down its pack rows and total row
    for (let col = 1; col <= 5; col++) {
      if (r > first) ws.mergeCells(first, col, r, col);
      ws.getCell(first, col).alignment = { vertical: "middle", wrapText: col <= 3 };
    }
    for (let row = first; row <= r; row++) {
      for (let col = 1; col <= lastCol; col++) {
        const cell = ws.getCell(row, col);
        if (fmtByCol[col]) cell.numFmt = fmtByCol[col];
        if (row === r && col >= 6) { fill(cell, SUBTOTAL); cell.font = { bold: true }; }
        else if (mi % 2 === 1) fill(cell, BAND);
      }
    }
    ws.getCell(first, 1).font = { bold: true };
    boxBorders(ws, first, 1, r, lastCol);
    r++;
  });

  // Grand total across molecules
  if (forecasts.length > 1) {
    ws.getRow(r).values = [
      "All molecules", null, null, null, null, null, null, null, null, null, null,
      ...yearNums.map((_, i) => sum(forecasts.map(f => f.summary.units[i]))),
      ...yearNums.map((_, i) => money(sum(forecasts.map(f => f.summary.revenue[i])))),
    ];
    for (let col = 1; col <= lastCol; col++) {
      const cell = ws.getCell(r, col);
      fill(cell, NAVY);
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      if (fmtByCol[col]) cell.numFmt = fmtByCol[col];
    }
    boxBorders(ws, r, 1, r, lastCol);
    r++;
  }
  boxBorders(ws, 3, 1, 4, lastCol);

  r++;
  const notes = [
    "Method",
    "Market units = the molecule's total UAE units (IQVIA, private + LPO) in the data year.",
    "Share of packs = each pack's share of the top product's units; Market total units = market units × share of packs.",
    "Penetration by number of competitors: 1 → 20%, 2–4 → 10%, 5+ → 5%. Y1 units = market total units × penetration.",
    `Each later year grows by ${Math.round(growthRate * 100)}%. CIF = retail ÷ 1.4 × 0.4; revenue = units × CIF.`,
  ];
  notes.forEach((t, i) => {
    const cell = ws.getCell(r + i, 1);
    cell.value = t;
    cell.font = i === 0 ? { bold: true, color: { argb: NAVY } } : { size: 9, color: { argb: "FF595959" } };
  });

  const widths = [22, 18, 20, 13, 16, 20, 28, 12, 12, 11, 14];
  ws.columns.forEach((col, i) => { col.width = widths[i] ?? 13; });

  // ── Sheet 2 — Molecule summary ──
  const ss = wb.addWorksheet("Summary", { views: [{ state: "frozen", xSplit: 1, ySplit: 4, showGridLines: false }] });
  titleRows(ss, "Revenue forecast — summary", subtitle);
  const sLast = headerRows(ss, 3, [
    { label: "Molecule", cols: ["Molecule", "Top product", "Data year", "Competitors", "Penetration", "Growth a year", `Market value (${c})`] },
    { label: "Units", cols: yearNums.map(y => `Y${y}`) },
    { label: `Revenue (${c})`, cols: [...yearNums.map(y => `Y${y}`), `${n}-year total`] },
  ]);
  const sUnit = 8, sRev = 8 + n;
  const sFmt: Record<number, string> = {
    5: "0%", 6: "0%", 7: FMT.money,
    ...Object.fromEntries(yearNums.map(y => [sUnit + y - 1, FMT.units])),
    ...Object.fromEntries([...yearNums, n + 1].map(y => [sRev + y - 1, FMT.money])),
  };
  forecasts.forEach((f, i) => {
    const row = 5 + i;
    ss.getRow(row).values = [
      f.molecule, f.product, f.analysis_year, f.competitors, f.penetration, growthRate, money(f.total_market_value),
      ...f.summary.units, ...f.summary.revenue.map(money), money(sum(f.summary.revenue)),
    ];
    for (let col = 1; col <= sLast; col++) {
      const cell = ss.getCell(row, col);
      if (sFmt[col]) cell.numFmt = sFmt[col];
      if (i % 2 === 1) fill(cell, BAND);
      if (col === 1 || col === sLast) cell.font = { bold: true };
    }
  });
  const totalRow = 5 + forecasts.length;
  ss.getRow(totalRow).values = [
    "Total", null, null, null, null, null, money(sum(forecasts.map(f => f.total_market_value))),
    ...yearNums.map((_, i) => sum(forecasts.map(f => f.summary.units[i]))),
    ...yearNums.map((_, i) => money(sum(forecasts.map(f => f.summary.revenue[i])))),
    money(sum(forecasts.map(f => sum(f.summary.revenue)))),
  ];
  for (let col = 1; col <= sLast; col++) {
    const cell = ss.getCell(totalRow, col);
    fill(cell, NAVY);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    if (sFmt[col]) cell.numFmt = sFmt[col];
  }
  boxBorders(ss, 3, 1, 4, sLast);
  boxBorders(ss, 5, 1, totalRow, sLast);
  const sWidths = [22, 18, 10, 12, 12, 12, 16];
  ss.columns.forEach((col, i) => { col.width = sWidths[i] ?? 13; });

  return wb;
}

export function forecastFileName(forecasts: MoleculeForecast[]) {
  const what = forecasts.length === 1 ? forecasts[0].molecule.replace(/[^A-Za-z0-9]+/g, "_") : "Forecast";
  return `COMIX_${what}_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Download the forecast as XLSX. */
export async function exportXlsx(forecasts: MoleculeForecast[], growthRate: number, fx: Fx = AED_FX, ratesDate?: string | null) {
  const file = await forecastXlsxFile(forecasts, growthRate, fx, ratesDate);
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The same XLSX as a File, e.g. to attach to a deal. */
export async function forecastXlsxFile(forecasts: MoleculeForecast[], growthRate: number, fx: Fx = AED_FX, ratesDate?: string | null): Promise<File> {
  const wb = await forecastWorkbook(forecasts, growthRate, fx, ratesDate);
  const data = await wb.xlsx.writeBuffer();
  return new File([data], forecastFileName(forecasts), { type: XLSX_TYPE });
}
