import type { MoleculeForecast } from "@/lib/api";
import { AED_FX, type Fx } from "@/lib/currency";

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
// One plain table (exceljs, since SheetJS's free build can't write styles): a
// navy header row, one row per pack with the molecule's columns repeated, no
// merged cells, title rows or total rows, so it sorts, filters and pivots.
// Inputs are values in blue; every calculated column is an Excel formula on
// them (the same maths as DetailedForecast.py), so the sheet recalculates.

type Cell = import("exceljs").Cell;

const SHEET_NAME = "Revenue forecast by pack";
const NAVY = "FF1F3864";        // header
const BAND = "FFF2F2F2";        // every other molecule
const LINE = "FF595959";        // cell borders
const INPUT_BLUE = "FF0000FF";  // input cells; formulas stay black

const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

function fill(cell: Cell, argb: string) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
}

/** Spreadsheet column letter for a 1-based column number (1 → A, 27 → AA). */
function colLetter(n: number) {
  let out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

/** The forecast workbook: one sheet, one row per pack, money in `fx.currency`. */
async function forecastWorkbook(forecasts: MoleculeForecast[], fx: Fx) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "COMIX";
  wb.created = new Date();

  const n = forecasts[0]?.summary.revenue.length ?? 3;
  const c = fx.currency;
  const years = Array.from({ length: n }, (_, i) => i + 1);
  const money = (aed: number) => aed * fx.rate;

  const columns: { key: string; header: string; width: number; fmt?: string; input?: boolean }[] = [
    { key: "molecule", header: "Molecule", width: 22 },
    { key: "product", header: "Top product", width: 18 },
    { key: "topMfr", header: "Top manufacturer", width: 20 },
    { key: "competitors", header: "Competitors", width: 12, fmt: "#,##0", input: true },
    { key: "penetration", header: "Penetration", width: 12, fmt: "0%" },
    { key: "growth", header: "Growth a year", width: 12, fmt: "0%", input: true },
    { key: "mktUnits", header: "Market units", width: 14, fmt: "#,##0", input: true },
    { key: "mktValue", header: `Market value (${c})`, width: 18, fmt: "#,##0", input: true },
    { key: "mfr", header: "Manufacturer", width: 20 },
    { key: "pack", header: "Pack", width: 28 },
    { key: "retail", header: `Retail (${c})`, width: 12, fmt: "#,##0.00", input: true },
    { key: "cif", header: `CIF (${c})`, width: 12, fmt: "#,##0.00" },
    { key: "packUnits", header: "Top product pack units", width: 14, fmt: "#,##0", input: true },
    { key: "share", header: "Share of packs", width: 12, fmt: "0.0%" },
    { key: "skuUnits", header: "Market total units", width: 14, fmt: "#,##0" },
    ...years.map(y => ({ key: `u${y}`, header: `Y${y} units`, width: 12, fmt: "#,##0" })),
    ...years.map(y => ({ key: `r${y}`, header: `Y${y} revenue (${c})`, width: 18, fmt: "#,##0" })),
  ];
  const L = Object.fromEntries(columns.map((col, i) => [col.key, colLetter(i + 1)]));

  const ws = wb.addWorksheet(SHEET_NAME, { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  ws.columns = columns.map(col => ({ key: col.key, header: col.header, width: col.width, style: col.fmt ? { numFmt: col.fmt } : {} }));

  const header = ws.getRow(1);
  header.height = 32;
  header.eachCell(cell => {
    fill(cell, NAVY);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });

  const lastRow = 1 + sum(forecasts.map(f => f.packs.length));
  const packUnitsCol = `$${L.packUnits}$2:$${L.packUnits}$${lastRow}`;
  const moleculeCol = `$${L.molecule}$2:$${L.molecule}$${lastRow}`;

  forecasts.forEach((f, mi) => {
    const topMfr = [...f.packs].sort((a, b) => b.pack_share - a.pack_share)[0]?.manufacturer ?? "";
    for (const p of f.packs) {
      const r = ws.rowCount + 1;
      const at = (key: string) => `${L[key]}${r}`;
      const cif = money(p.cif_price);
      // Each formula carries its computed result, so the file shows numbers before Excel recalculates
      const values: Record<string, unknown> = {
        molecule: f.molecule,
        product: f.product,
        topMfr,
        competitors: f.competitors,
        penetration: { formula: `IF(${at("competitors")}=1,0.2,IF(${at("competitors")}<=4,0.1,0.05))`, result: f.penetration },
        growth: f.growth_rate,
        mktUnits: f.total_market_units,
        mktValue: money(f.total_market_value),
        mfr: p.manufacturer,
        pack: p.pack,
        retail: money(p.retail_price),
        cif: { formula: `${at("retail")}/1.4*0.4`, result: cif },
        packUnits: p.pack_units,
        share: { formula: `${at("packUnits")}/SUMIFS(${packUnitsCol},${moleculeCol},${at("molecule")})`, result: p.pack_share },
        skuUnits: { formula: `${at("mktUnits")}*${at("share")}`, result: f.total_market_units * p.pack_share },
      };
      years.forEach((y, i) => {
        values[`u${y}`] = y === 1
          ? { formula: `${at("skuUnits")}*${at("penetration")}`, result: p.units[0] }
          : { formula: `${at(`u${y - 1}`)}*(1+${at("growth")})`, result: p.units[i] };
        values[`r${y}`] = { formula: `${at(`u${y}`)}*${at("cif")}`, result: p.units[i] * cif };
      });

      const row = ws.addRow(values);
      columns.forEach((col, i) => {
        const cell = row.getCell(i + 1);
        if (mi % 2 === 1) fill(cell, BAND);
        if (col.input) cell.font = { color: { argb: INPUT_BLUE } };
      });
    }
  });

  // Hard borders on every cell of the table
  const thin = { style: "thin" as const, color: { argb: LINE } };
  for (let r = 1; r <= ws.rowCount; r++) {
    for (let col = 1; col <= columns.length; col++) {
      ws.getCell(r, col).border = { top: thin, bottom: thin, left: thin, right: thin };
    }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };

  return wb;
}

export function forecastFileName(forecasts: MoleculeForecast[]) {
  const what = forecasts.length === 1 ? forecasts[0].molecule.replace(/[^A-Za-z0-9]+/g, "_") : "Forecast";
  return `COMIX_${what}_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Download the forecast as XLSX. */
export async function exportXlsx(forecasts: MoleculeForecast[], fx: Fx = AED_FX) {
  const file = await forecastXlsxFile(forecasts, fx);
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The same XLSX as a File, e.g. to attach to a deal. */
export async function forecastXlsxFile(forecasts: MoleculeForecast[], fx: Fx = AED_FX): Promise<File> {
  const wb = await forecastWorkbook(forecasts, fx);
  const data = await wb.xlsx.writeBuffer();
  return new File([data], forecastFileName(forecasts), { type: XLSX_TYPE });
}
