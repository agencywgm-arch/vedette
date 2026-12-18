import { neon } from "@neondatabase/serverless";
import { collection } from "@/data/collection";

export type OrderStatus = "nouvelle" | "preparation" | "expediee" | "livree" | "annulee";
export type ReturnStatus = "demandee" | "acceptee" | "recue" | "remboursee" | "refusee";
export type TicketStatus = "ouvert" | "en_cours" | "resolu";

export const ORDER_STATUSES: OrderStatus[] = ["nouvelle", "preparation", "expediee", "livree", "annulee"];
export const RETURN_STATUSES: ReturnStatus[] = ["demandee", "acceptee", "recue", "remboursee", "refusee"];
export const TICKET_STATUSES: TicketStatus[] = ["ouvert", "en_cours", "resolu"];

export interface Customer {
  name: string;
  email: string;
  city?: string;
}
export interface OrderLine {
  itemId: string;
  name: string;
  color: string;
  size: string;
  qty: number;
  price: number;
}
export interface Order {
  id: string;
  createdAt: string;
  customer: Customer;
  lines: OrderLine[];
  total: number;
  status: OrderStatus;
  note: string;
  /** Shipping: filled in by staff, shown to the customer on the tracking page. */
  carrier?: string;
  tracking?: string;
  /** Free message shown to the customer (e.g. "Livraison en point relais"). */
  message?: string;
  /** Set once Stripe has confirmed the payment (webhook). */
  paid?: boolean;
  stripeSession?: string;
  /** Delivery address collected by Stripe Checkout. */
  shippingAddress?: string;
  /** Delivery fee included in `total`, in euros. */
  shipping?: number;
  /** Every status the order went through, oldest first. */
  history?: { status: OrderStatus; at: string }[];
}
export interface ReturnRequest {
  id: string;
  createdAt: string;
  orderId: string;
  customer: Customer;
  itemName: string;
  reason: string;
  status: ReturnStatus;
  note: string;
}
export interface TicketMessage {
  from: "client" | "staff";
  at: string;
  text: string;
}
export interface Ticket {
  id: string;
  createdAt: string;
  customer: Customer;
  subject: string;
  channel: "email" | "chat" | "instagram";
  status: TicketStatus;
  messages: TicketMessage[];
  note: string;
}
export interface Db {
  orders: Order[];
  returns: ReturnRequest[];
  tickets: Ticket[];
}

const KEY = "vedette:staff:v1";

/** Upstash / Vercel KV REST credentials, when a database is connected. */
function kv() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

/** Neon / Postgres connection string, when a Postgres database is connected (it wins over the Redis one). */
function pgUrl() {
  return process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? null;
}

export const isPersistent = () => pgUrl() !== null || kv() !== null;

type Sql = ReturnType<typeof neon<false, false>>;
let pgReady: Promise<Sql> | null = null;
/** One HTTP-based client per server instance; the table is created the first time it is needed. */
function pg(): Promise<Sql> {
  if (pgReady) return pgReady;
  const ready = (async () => {
    const sql = neon(pgUrl() as string);
    await sql`CREATE TABLE IF NOT EXISTS vedette_kv (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`;
    return sql;
  })();
  pgReady = ready;
  ready.catch(() => {
    pgReady = null;
  });
  return ready;
}

const ORDER_FLOW: OrderStatus[] = ["nouvelle", "preparation", "expediee", "livree"];
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function line(itemId: string, color: string, size: string, qty = 1): OrderLine {
  const it = collection.find((c) => c.id === itemId);
  return { itemId, name: it?.name ?? itemId, color, size, qty, price: it?.price ?? 0 };
}
const sum = (ls: OrderLine[]) => ls.reduce((t, l) => t + l.price * l.qty, 0);

/** Demo data shown until a database is connected. */
function seed(): Db {
  const o = (id: string, h: number, c: Customer, ls: OrderLine[], status: OrderStatus): Order => ({
    id, createdAt: ago(h), customer: c, lines: ls, total: sum(ls), status, note: "",
    history: ORDER_FLOW.slice(0, Math.max(1, ORDER_FLOW.indexOf(status) + 1)).map((st, i) => ({ status: st, at: ago(Math.max(0, h - i * 6)) })),
  });
  const orders: Order[] = [
    o("CMD-48213", 1, { name: "Yanis B.", email: "yanis.b@example.com", city: "Paris" }, [line("black-jacket", "Noir", "M"), line("cap-vedette", "Noir", "TU")], "nouvelle"),
    o("CMD-48212", 3, { name: "Inès M.", email: "ines.m@example.com", city: "Lyon" }, [line("jparis-tee", "Blanc", "S")], "nouvelle"),
    o("CMD-48207", 9, { name: "Karim D.", email: "karim.d@example.com", city: "Marseille" }, [line("jparis-sweat", "Gris", "L"), line("paris-polo", "Marine", "L")], "preparation"),
    o("CMD-48199", 26, { name: "Léa R.", email: "lea.r@example.com", city: "Bordeaux" }, [line("sac-vedette", "Bleu ciel", "TU")], "expediee"),
    o("CMD-48180", 70, { name: "Moussa T.", email: "moussa.t@example.com", city: "Lille" }, [line("champions-tee", "Noir", "XL")], "livree"),
    o("CMD-48171", 96, { name: "Sarah K.", email: "sarah.k@example.com", city: "Nantes" }, [line("rainbow-jersey", "Blanc", "M")], "annulee"),
  ];
  for (const x of orders) {
    if (x.status === "expediee" || x.status === "livree") {
      x.carrier = "colissimo";
      x.tracking = "6A12345678901";
    }
  }
  const returns: ReturnRequest[] = [
    { id: "RET-3304", createdAt: ago(5), orderId: "CMD-48180", customer: { name: "Moussa T.", email: "moussa.t@example.com" }, itemName: "T-SHIRT « NBA CHAMPIONSHIRT »", reason: "Taille trop grande, souhaite un L.", status: "demandee", note: "" },
    { id: "RET-3299", createdAt: ago(30), orderId: "CMD-48150", customer: { name: "Julie P.", email: "julie.p@example.com" }, itemName: "PULL « MONOPULL »", reason: "Ne convient pas.", status: "acceptee", note: "Étiquette retour envoyée." },
    { id: "RET-3291", createdAt: ago(80), orderId: "CMD-48120", customer: { name: "Adam F.", email: "adam.f@example.com" }, itemName: "ROCKSTAR – VEDETTE X ISAIAH DENZEL", reason: "Fermeture éclair défectueuse.", status: "recue", note: "Colis reçu, à contrôler." },
  ];
  const tickets: Ticket[] = [
    { id: "SAV-901", createdAt: ago(2), customer: { name: "Nora A.", email: "nora.a@example.com" }, subject: "Où en est ma commande ?", channel: "email", status: "ouvert", note: "", messages: [{ from: "client", at: ago(2), text: "Bonjour, je n'ai pas reçu de numéro de suivi pour ma commande d'hier." }] },
    { id: "SAV-898", createdAt: ago(7), customer: { name: "@zak.paris", email: "zak@example.com" }, subject: "Tailles du polo", channel: "instagram", status: "en_cours", note: "", messages: [{ from: "client", at: ago(7), text: "Le polo taille grand ou normal ? Je fais 1m85." }, { from: "staff", at: ago(6), text: "Il taille ample, un M suffit avec ta taille." }] },
    { id: "SAV-890", createdAt: ago(28), customer: { name: "Hugo L.", email: "hugo.l@example.com" }, subject: "Changer l'adresse de livraison", channel: "chat", status: "resolu", note: "Adresse corrigée.", messages: [{ from: "client", at: ago(28), text: "Je me suis trompé de code postal, est-ce modifiable ?" }, { from: "staff", at: ago(27), text: "C'est corrigé, merci de nous avoir prévenus." }] },
  ];
  return { orders, returns, tickets };
}

const g = globalThis as unknown as { __staffDb?: Db; __kv?: Record<string, unknown> };

/** Small standalone values (stock, settings) live on their own keys, so editing one never rewrites the orders. */
export async function readKey<T>(key: string, fallback: T): Promise<T> {
  if (pgUrl()) {
    const sql = await pg();
    const rows = (await sql`SELECT value FROM vedette_kv WHERE key = ${key}`) as { value: T }[];
    return rows[0]?.value ?? fallback;
  }
  const k = kv();
  if (k) {
    const res = await fetch(`${k.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${k.token}` },
      cache: "no-store",
    });
    const body = (await res.json()) as { result: string | null };
    return body.result ? (JSON.parse(body.result) as T) : fallback;
  }
  return ((g.__kv ??= {})[key] as T | undefined) ?? fallback;
}

export async function writeKey(key: string, value: unknown): Promise<void> {
  if (pgUrl()) {
    const sql = await pg();
    await sql`INSERT INTO vedette_kv (key, value) VALUES (${key}, ${JSON.stringify(value)}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return;
  }
  const k = kv();
  if (k) {
    await fetch(`${k.url}/set/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${k.token}` },
      body: JSON.stringify(value),
      cache: "no-store",
    });
    return;
  }
  (g.__kv ??= {})[key] = value;
}

/** Sizes that are out of stock, per product id. */
export type Stock = Record<string, string[]>;
export const loadStock = () => readKey<Stock>("vedette:stock:v1", {});
export const saveStock = (stock: Stock) => writeKey("vedette:stock:v1", stock);

/** Shop settings the team can change from the staff dashboard. */
export interface Settings {
  /** Flat delivery fee in euros, added once to every order. */
  shippingFee: number;
}
export const DEFAULT_SETTINGS: Settings = { shippingFee: 10 };
export async function loadSettings(): Promise<Settings> {
  const saved = await readKey<Partial<Settings>>("vedette:settings:v1", {});
  const fee = Number(saved.shippingFee);
  return { shippingFee: Number.isFinite(fee) && fee >= 0 && fee <= 100 ? Math.round(fee * 100) / 100 : DEFAULT_SETTINGS.shippingFee };
}
export const saveSettings = (settings: Settings) => writeKey("vedette:settings:v1", settings);

/** Prices the team changed from the dashboard, per product id (euros). A piece with no entry keeps its catalogue price. */
export type PriceOverrides = Record<string, number>;
export async function loadPrices(): Promise<PriceOverrides> {
  const saved = await readKey<Record<string, unknown>>("vedette:prices:v1", {});
  const out: PriceOverrides = {};
  for (const [id, v] of Object.entries(saved)) {
    const n = Number(v);
    if (collection.some((c) => c.id === id) && Number.isFinite(n) && n > 0 && n <= 5000) out[id] = Math.round(n * 100) / 100;
  }
  return out;
}
export const savePrices = (prices: PriceOverrides) => writeKey("vedette:prices:v1", prices);
export const priceFor = (item: { id: string; price: number }, o: PriceOverrides) => o[item.id] ?? item.price;

/** The names of the pieces in this basket that are out of stock, or [] when all can be sold. */
export function soldOutLines(lines: { itemId: string; name: string; size: string }[], stock: Stock): string[] {
  return [...new Set(lines.filter((l) => stock[l.itemId]?.includes(l.size)).map((l) => `${l.name} (${l.size})`))];
}

export async function loadDb(): Promise<Db> {
  if (pgUrl()) {
    const sql = await pg();
    const rows = (await sql`SELECT value FROM vedette_kv WHERE key = ${KEY}`) as { value: Db }[];
    if (rows[0]?.value) return rows[0].value;
    const fresh: Db = { orders: [], returns: [], tickets: [] };
    await saveDb(fresh);
    return fresh;
  }
  const k = kv();
  if (k) {
    const res = await fetch(`${k.url}/get/${encodeURIComponent(KEY)}`, {
      headers: { Authorization: `Bearer ${k.token}` },
      cache: "no-store",
    });
    const body = (await res.json()) as { result: string | null };
    if (body.result) return JSON.parse(body.result) as Db;
    const fresh: Db = { orders: [], returns: [], tickets: [] };
    await saveDb(fresh);
    return fresh;
  }
  return (g.__staffDb ??= seed());
}

export async function saveDb(db: Db): Promise<void> {
  if (pgUrl()) {
    const sql = await pg();
    await sql`INSERT INTO vedette_kv (key, value) VALUES (${KEY}, ${JSON.stringify(db)}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return;
  }
  const k = kv();
  if (k) {
    await fetch(`${k.url}/set/${encodeURIComponent(KEY)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${k.token}` },
      body: JSON.stringify(db),
      cache: "no-store",
    });
    return;
  }
  g.__staffDb = db;
}

export const newId = (prefix: string) =>
  `${prefix}-${Math.floor(10000 + Math.random() * 89999)}`;

/** Tiny per-IP brake for the public intake endpoints. */
const hits = new Map<string, number[]>();
export function tooMany(ip: string, perMinute = 8): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > perMinute;
}

export const clean = (v: unknown, max = 200): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

export const validEmail = (e: string) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
