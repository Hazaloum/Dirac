"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Crown } from "lucide-react";
import { api, type MoleculeProductCompany, type MoleculeProducts } from "@/lib/api";

// ─── Molecule drawer: the originator's and top sellers' products, pack by pack ──
// IQVIA gives pack, strength, form, retail price, launch, sales and channel split;
// MOHAP adds the registered public price and the local agent (matched on trade name).

function aed(v: number | null | undefined): string {
  if (v == null) return "—";
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return v.toFixed(0);
}

function price(v: number | null | undefined): string {
  return v == null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  const color = tone === "up" ? "text-emerald-700" : tone === "down" ? "text-rose-700" : "text-surface-800";
  return (
    <span className="whitespace-nowrap">
      <span className="text-surface-500">{label} </span>
      <span className={`font-semibold ${color}`}>{value}</span>
    </span>
  );
}

function CompanyBlock({ c, endYear, defaultOpen }: { c: MoleculeProductCompany; endYear?: number; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border border-surface-200 bg-white">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-start gap-2 p-3 text-left">
        {open ? <ChevronDown className="w-4 h-4 mt-0.5 text-surface-500 shrink-0" />
              : <ChevronRight className="w-4 h-4 mt-0.5 text-surface-500 shrink-0" />}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-surface-800">{c.manufacturer}</span>
            {c.originator && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                <Crown className="w-3 h-3" /> Originator
              </span>
            )}
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-100 text-surface-600 border border-surface-200">#{c.rank} by value</span>
          </div>
          <p className="text-[11px] text-surface-500 mt-0.5">
            {c.corporation && c.corporation.toLowerCase() !== c.manufacturer.toLowerCase() ? `${c.corporation} · ` : ""}
            AED {aed(c.value)} in {endYear ?? "end year"} · {c.share_pct ?? 0}% of the molecule
          </p>
        </div>
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-3">
          {c.products.map((p) => (
            <div key={p.product} className="rounded-md bg-surface-50 border border-surface-200/70 p-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-surface-800">{p.product}</span>
                <span className="text-[11px] text-surface-500 whitespace-nowrap">
                  AED {aed(p.value)}{p.share_of_company_pct != null && c.products.length > 1 ? ` · ${p.share_of_company_pct}% of company` : ""}
                </span>
              </div>
              {p.mohap.agents.length > 0 && (
                <p className="text-[11px] text-surface-600 mt-0.5">UAE agent: <span className="font-medium">{p.mohap.agents.join(", ")}</span></p>
              )}

              <div className="mt-2 divide-y divide-surface-200/60">
                {p.packs.map((k, i) => (
                  <div key={`${k.pack}-${k.form}-${i}`} className="py-1.5">
                    <p className="text-[11px] text-surface-800">
                      <span className="font-medium">{k.pack || "—"}</span>
                      {k.strength && <span className="text-surface-500"> · {k.strength}</span>}
                      {k.form && <span className="text-surface-500"> · {k.form}</span>}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] mt-0.5">
                      <Stat label="Retail" value={k.retail_price != null ? `AED ${price(k.retail_price)}` : "—"} />
                      <Stat label="CIF" value={k.cif_price != null ? `AED ${price(k.cif_price)}` : "—"} />
                      {k.launch && <Stat label="Launch" value={k.launch} />}
                      <Stat label="Value" value={`AED ${aed(k.value)}`} />
                      <Stat label="Units" value={aed(k.units)} />
                      {k.private_pct != null && <Stat label="Private" value={`${k.private_pct}%`} />}
                      {k.value_cagr != null && (
                        <Stat label="CAGR" value={`${k.value_cagr > 0 ? "+" : ""}${k.value_cagr}%`} tone={k.value_cagr >= 0 ? "up" : "down"} />
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {p.mohap.packs.length > 0 && (
                <details className="mt-2">
                  <summary className="text-[11px] text-pharma-800 cursor-pointer select-none">
                    MOHAP registrations ({p.mohap.packs.length})
                  </summary>
                  <div className="mt-1.5 divide-y divide-surface-200/60">
                    {p.mohap.packs.map((r, i) => (
                      <div key={`${r.name}-${r.pack}-${i}`} className="py-1 text-[11px] flex justify-between gap-2">
                        <span className="text-surface-700 min-w-0">
                          {r.name}{r.form ? ` · ${r.form}` : ""}{r.pack ? ` · ${r.pack}` : ""}
                        </span>
                        <span className="font-semibold text-surface-800 whitespace-nowrap">{r.price != null ? `AED ${price(r.price)}` : "no price"}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function LeaderProducts({ molecule }: { molecule: string }) {
  const [data, setData] = useState<MoleculeProducts | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError(false);
    api.getMoleculeProducts(molecule)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [molecule]);

  if (error) return <p className="text-xs text-rose-700">Could not load products.</p>;
  if (!data) return <p className="text-xs text-surface-500">Loading…</p>;
  if (!data.found || !data.companies.length) return <p className="text-xs text-surface-500">No IQVIA products for this molecule.</p>;

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-surface-500">
        Prices: IQVIA retail, CIF = retail ÷ 1.4 × 0.4; value and units for {data.end_year}. MOHAP public prices and agents matched on trade name.
      </p>
      {data.companies.map((c, i) => (
        <CompanyBlock key={c.manufacturer} c={c} endYear={data.end_year} defaultOpen={i === 0} />
      ))}
    </div>
  );
}
