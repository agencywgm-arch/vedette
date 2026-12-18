import { NextResponse } from "next/server";
import { collection } from "@/data/collection";
import { staffAuthorized } from "@/lib/staff/guard";
import { loadPrices, savePrices } from "@/lib/staff/store";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  return NextResponse.json({
    prices: await loadPrices(),
    items: collection.filter((c) => !c.locked).map((c) => ({ id: c.id, name: c.name, category: c.category, price: c.price })),
  });
}

/** { id, price } sets a new price in euros (0.01 to 5000); { id, price: null } goes back to the catalogue price. */
export async function POST(req: Request) {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  let body: { id?: unknown; price?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const item = collection.find((c) => c.id === body.id && !c.locked);
  if (!item) return NextResponse.json({ error: "Produit inconnu" }, { status: 400 });
  const prices = await loadPrices();
  if (body.price === null) delete prices[item.id];
  else {
    const n = typeof body.price === "number" ? body.price : Number(String(body.price ?? "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0 || n > 5000)
      return NextResponse.json({ error: "Le prix doit être entre 0,01 € et 5000 €" }, { status: 400 });
    const r = Math.round(n * 100) / 100;
    if (r === item.price) delete prices[item.id];
    else prices[item.id] = r;
  }
  await savePrices(prices);
  return NextResponse.json({ prices });
}
