import { NextResponse } from "next/server";
import { staffAuthorized } from "@/lib/staff/guard";
import { sendPush } from "@/lib/staff/push";

export const dynamic = "force-dynamic";

/** Sends a test notification to every registered device. */
export async function POST() {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const r = await sendPush({
    title: "Vedette · notification de test",
    body: "Ça marche : tu seras prévenu à chaque nouvelle commande.",
    tag: "test",
  });
  return NextResponse.json(r);
}
