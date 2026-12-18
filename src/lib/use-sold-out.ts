"use client";

import { useEffect, useState } from "react";

export type SoldOut = Record<string, string[]>;

/** Sizes the team has marked out of stock, re-read each time the component mounts. A failure means nothing is greyed out. */
export function useSoldOut(): SoldOut {
  const [soldOut, setSoldOut] = useState<SoldOut>({});
  useEffect(() => {
    let live = true;
    fetch("/api/stock", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { soldOut?: SoldOut } | null) => {
        if (live && d?.soldOut) setSoldOut(d.soldOut);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return soldOut;
}

export const isSizeGone = (s: SoldOut, id: string, size: string) => !!s[id]?.includes(size);
export const isItemGone = (s: SoldOut, id: string, sizes: string[]) =>
  sizes.length > 0 && sizes.every((z) => isSizeGone(s, id, z));

/** Available pieces first, then sold-out ones, then the locked ("bientôt") ones. Stable within each group. */
export function orderByAvailability<T extends { id: string; sizes: string[]; locked?: boolean }>(items: T[], s: SoldOut): T[] {
  const rank = (i: T) => (i.locked ? 2 : isItemGone(s, i.id, i.sizes) ? 1 : 0);
  return items.map((it, idx) => ({ it, idx })).sort((a, b) => rank(a.it) - rank(b.it) || a.idx - b.idx).map((x) => x.it);
}

/** Price overrides set by the team, per product id, re-read each time the component mounts. Failure = catalogue prices. */
export function usePrices(): Record<string, number> {
  const [prices, setPrices] = useState<Record<string, number>>({});
  useEffect(() => {
    let live = true;
    fetch("/api/prices", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { prices?: Record<string, number> } | null) => {
        if (live && d?.prices) setPrices(d.prices);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return prices;
}
