import { NextResponse } from "next/server";
import { staffAuthorized } from "@/lib/staff/guard";
import { addSub, loadSubs, removeSub, validSub, vapidKeys } from "@/lib/staff/push";

export const dynamic = "force-dynamic";

/** The public key the browser needs to subscribe, and how many devices are registered. */
export async function GET() {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const [k, subs] = await Promise.all([vapidKeys(), loadSubs()]);
  return NextResponse.json({
    publicKey: k.publicKey,
    devices: subs.map((s) => ({ label: s.label, since: s.createdAt, tail: s.endpoint.slice(-6) })),
  });
}

/** Registers this device: { subscription, label }. Sending the same device again just refreshes it. */
export async function POST(req: Request) {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  let body: { subscription?: unknown; label?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalide" }, { status: 400 });
  }
  const sub = body.subscription;
  if (!validSub(sub)) return NextResponse.json({ error: "Abonnement invalide" }, { status: 400 });
  await addSub({ ...sub, label: typeof body.label === "string" ? body.label : "" });
  return NextResponse.json({ ok: true, devices: (await loadSubs()).length });
}

/** Stops notifications for this device: { endpoint }. */
export async function DELETE(req: Request) {
  if (!(await staffAuthorized())) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof body?.endpoint !== "string") return NextResponse.json({ error: "Appareil inconnu" }, { status: 400 });
  await removeSub(body.endpoint);
  return NextResponse.json({ ok: true, devices: (await loadSubs()).length });
}
