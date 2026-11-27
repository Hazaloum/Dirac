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

type Cell = import("exceljs").Cell;

const SHEET_NAME = "Revenue forecast by pack";
const NAVY = "FF1F3864";  // header
const BAND = "FFF2F2F2";  // every other molecule
const LINE = "FF595959";  // cell borders

function fill(cell: Cell, argb: string) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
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

  const columns: { header: string; width: number; fmt?: string }[] = [
    { header: "Molecule", width: 22 },
    { header: "Top product", width: 18 },
    { header: "Top manufacturer", width: 20 },
    { header: "Competitors", width: 12, fmt: "#,##0" },
    { header: "Penetration", width: 12, fmt: "0%" },
    { header: "Growth a year", width: 12, fmt: "0%" },
    { header: "Market units", width: 14, fmt: "#,##0" },
    { header: `Market value (${c})`, width: 18, fmt: "#,##0" },
    { header: "Manufacturer", width: 20 },
    { header: "Pack", width: 28 },
    { header: `Retail (${c})`, width: 12, fmt: "#,##0.00" },
    { header: `CIF (${c})`, width: 12, fmt: "#,##0.00" },
    { header: "Share of packs", width: 12, fmt: "0.0%" },
    { header: "Market total units", width: 14, fmt: "#,##0" },
    ...years.map(y => ({ header: `Y${y} units`, width: 12, fmt: "#,##0" })),
    ...years.map(y => ({ header: `Y${y} revenue (${c})`, width: 18, fmt: "#,##0" })),
  ];

  const ws = wb.addWorksheet(SHEET_NAME, { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] });
  ws.columns = columns.map(col => ({ header: col.header, width: col.width, style: col.fmt ? { numFmt: col.fmt } : {} }));

  const header = ws.getRow(1);
  header.height = 32;
  header.eachCell(cell => {
    fill(cell, NAVY);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });

  forecasts.forEach((f, mi) => {
    const topMfr = [...f.packs].sort((a, b) => b.pack_share - a.pack_share)[0]?.manufacturer ?? "";
    for (const p of f.packs) {
      const row = ws.addRow([
        f.molecule, f.product, topMfr, f.competitors, f.penetration, f.growth_rate,
        f.total_market_units, money(f.total_market_value),
        p.manufacturer, p.pack, money(p.retail_price), money(p.cif_price), p.pack_share,
        f.total_market_units * p.pack_share,
        ...p.units, ...p.revenue.map(money),
      ]);
      if (mi % 2 === 1) row.eachCell({ includeEmpty: true }, cell => fill(cell, BAND));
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
