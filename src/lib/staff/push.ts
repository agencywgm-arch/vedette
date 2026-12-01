import * as webpush from "web-push";
import { readKey, writeKey } from "./store";

/** One phone or computer that asked to be notified. */
export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** What the owner called the device, e.g. "iPhone", shown in the dashboard. */
  label: string;
  createdAt: string;
}

const SUBS_KEY = "vedette:push:subs:v1";
const VAPID_KEY = "vedette:push:vapid:v1";
const SITE = () => process.env.NEXT_PUBLIC_SITE_URL ?? "https://vedette620.com";

/** Only the browsers' own push services: the server calls this address, so an arbitrary one would be a way to reach other servers. */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
  ".push.services.mozilla.com",
];
export function validSub(s: unknown): s is PushSub {
  const x = s as Partial<PushSub> | null;
  if (!x || typeof x.endpoint !== "string" || x.endpoint.length > 1000) return false;
  if (typeof x.keys?.p256dh !== "string" || typeof x.keys?.auth !== "string") return false;
  if (x.keys.p256dh.length > 200 || x.keys.auth.length > 100) return false;
  try {
    const u = new URL(x.endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((h) => (h.startsWith(".") ? u.hostname.endsWith(h) : u.hostname === h));
  } catch {
    return false;
  }
}

let vapid: { publicKey: string; privateKey: string } | null = null;
/** The server's signing keys: made once, kept in the database, so there is nothing to set up in Vercel. */
export async function vapidKeys() {
  if (vapid) return vapid;
  let k = await readKey<{ publicKey: string; privateKey: string } | null>(VAPID_KEY, null);
  if (!k?.publicKey || !k.privateKey) {
    k = webpush.generateVAPIDKeys();
    await writeKey(VAPID_KEY, k);
    // two servers waking up together may both have made a pair: the one saved last wins, so read it back
    k = (await readKey<typeof k>(VAPID_KEY, k)) ?? k;
  }
  vapid = k;
  return k;
}

export const loadSubs = () => readKey<PushSub[]>(SUBS_KEY, []);
const saveSubs = (subs: PushSub[]) => writeKey(SUBS_KEY, subs);

export async function addSub(sub: PushSub) {
  const subs = (await loadSubs()).filter((s) => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: sub.keys, label: String(sub.label ?? "").slice(0, 40), createdAt: new Date().toISOString() });
  await saveSubs(subs.slice(-30));
}
export async function removeSub(endpoint: string) {
  await saveSubs((await loadSubs()).filter((s) => s.endpoint !== endpoint));
}

export interface PushMessage {
  title: string;
  body: string;
  /** Page opened when the notification is tapped. */
  url?: string;
  /** A second notification with the same tag replaces the first. */
  tag?: string;
}

/** Sends a notification to every registered device. Never throws: a failed alert must not break the order that triggered it. */
export async function sendPush(msg: PushMessage): Promise<{ sent: number; failed: number }> {
  try {
    const subs = await loadSubs();
    if (subs.length === 0) return { sent: 0, failed: 0 };
    const k = await vapidKeys();
    const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url ?? "/staff", tag: msg.tag });
    const results = await Promise.allSettled(
      subs.map((s) =>
        webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, {
          vapidDetails: { subject: SITE(), publicKey: k.publicKey, privateKey: k.privateKey },
          TTL: 60 * 60 * 24,
          urgency: "high",
          timeout: 4000,
        }),
      ),
    );
    // a device that uninstalled the site or turned notifications off answers 404 / 410: forget it
    const dead = new Set<string>();
    results.forEach((r, i) => {
      const code = r.status === "rejected" ? (r.reason as { statusCode?: number })?.statusCode : 0;
      if (code === 404 || code === 410) dead.add(subs[i].endpoint);
    });
    if (dead.size) await saveSubs((await loadSubs()).filter((s) => !dead.has(s.endpoint)));
    const sent = results.filter((r) => r.status === "fulfilled").length;
    return { sent, failed: results.length - sent };
  } catch {
    return { sent: 0, failed: 0 };
  }
}
