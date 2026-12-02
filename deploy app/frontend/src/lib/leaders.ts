"use client";

import { useEffect, useState } from "react";
import { api, type MarketLeader, type MoleculeCard } from "@/lib/api";

/**
 * Cards saved before `leader_product` existed carry the market leader but not its trade
 * name. This looks those molecules up once (POST /api/analysis/leaders) so every card can
 * show "TRADE NAME · COMPANY". Keyed by upper-case molecule; empty until the reply lands.
 */
export function useLeaderBackfill(cards: MoleculeCard[]) {
  const [leaders, setLeaders] = useState<Record<string, MarketLeader>>({});
  const missing = cards
    .filter((m) => m.in_iqvia && !m.leader_product)
    .map((m) => m.molecule.toUpperCase())
    .sort()
    .join("|");

  useEffect(() => {
    if (!missing) return;
    let live = true;
    api.getLeaders(missing.split("|"))
      .then((r) => live && setLeaders((prev) => ({ ...prev, ...r.leaders })))
      .catch(() => { /* the card still shows the company it has */ });
    return () => { live = false; };
  }, [missing]);

  return leaders;
}
