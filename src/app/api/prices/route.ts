import { NextResponse } from "next/server";
import { loadPrices } from "@/lib/staff/store";

export const dynamic = "force-dynamic";

/** Prices changed by the team, per product id. Public, read-only. Empty when nothing was changed. */
export async function GET() {
  try {
    return NextResponse.json({ prices: await loadPrices() }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ prices: {} });
  }
}
