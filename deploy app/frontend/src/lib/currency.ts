"use client";

import { useEffect, useState } from "react";
import { api, type Currency, type FxRates } from "@/lib/api";

export type { Currency };
export const CURRENCIES: Currency[] = ["AED", "USD", "EUR"];

/** The currency a forecast is shown in, and how many of it 1 AED buys. */
export interface Fx {
  currency: Currency;
  rate: number;
}

export const AED_FX: Fx = { currency: "AED", rate: 1 };

/** Converts an AED amount and formats it short: "USD 1.2M". */
export function fmtMoney(aed: number, fx: Fx = AED_FX) {
  const v = aed * fx.rate;
  const c = fx.currency;
  if (Math.abs(v) >= 1_000_000_000) return `${c} ${(v / 1_000_000_000).toFixed(1)}B`;
  if (Math.abs(v) >= 1_000_000)     return `${c} ${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1_000)         return `${c} ${(v / 1_000).toFixed(0)}K`;
  return `${c} ${v.toFixed(0)}`;
}

/** A per-pack price (retail / CIF) converted, two decimals. */
export function fmtPrice(aed: number, fx: Fx = AED_FX) {
  return (aed * fx.rate).toFixed(2);
}

/** Loads the live rates once; null until they arrive (AED works without them). */
export function useFxRates() {
  const [fx, setFx] = useState<FxRates | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api.getFx()
      .then((r) => live && setFx(r))
      .catch((e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, []);
  return { fx, error };
}
