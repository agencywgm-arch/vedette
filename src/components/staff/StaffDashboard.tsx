"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, thumbFor } from "@/data/collection";
import PushSettings from "./PushSettings";
import { CARRIERS, SHIP_LABEL, carrierName, trackingUrl } from "@/lib/shipping";
import type { Db, Order, ReturnRequest, Ticket } from "@/lib/staff/store";

type Data = Db & { demo: boolean; weak: boolean };
type Tab = "orders" | "returns" | "tickets" | "stock" | "settings";
type ListTab = Exclude<Tab, "stock" | "settings">;
type SoldOut = Record<string, string[]>;

const ORDER_LABEL: Record<string, string> = { ...SHIP_LABEL, nouvelle: "Nouvelle" };
const RETURN_LABEL: Record<string, string> = {
  demandee: "Demandé",
  acceptee: "Accepté",
  recue: "Colis reçu",
  remboursee: "Remboursé",
  refusee: "Refusé",
};
const TICKET_LABEL: Record<string, string> = {
  ouvert: "Ouvert",
  en_cours: "En cours",
  resolu: "Résolu",
};
const LABELS: Record<Tab, Record<string, string>> = {
  orders: ORDER_LABEL,
  returns: RETURN_LABEL,
  tickets: TICKET_LABEL,
  stock: {},
  settings: {},
};

const euro = (n: number) => `${n.toFixed(2).replace(".", ",")} €`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** A Stripe checkout that was started but never paid. */
const ABANDON_AFTER_MS = 30 * 60_000;
const unpaid = (o: Order) => !o.paid && !!o.stripeSession;

export default function StaffDashboard() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>("orders");
  const [needTracking, setNeedTracking] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState(0);
  const [soldOut, setSoldOut] = useState<SoldOut>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/staff/data", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/staff/login");
        return;
      }
      setData((await res.json()) as Data);
      fetch("/api/staff/stock", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { soldOut?: SoldOut } | null) => d?.soldOut && setSoldOut(d.soldOut))
        .catch(() => {});
      setLoadedAt(Date.now());
      setError("");
    } catch {
      setError("Impossible de charger les données.");
    }
  }, [router]);

  useEffect(() => {
    // initial load + a refresh every minute so new orders show up
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function patch(kind: ListTab, id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/staff/items/${kind}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) return void router.replace("/staff/login");
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      setError(d?.error ?? "La modification a échoué.");
    } else setError("");
    await load();
  }

  /** Sets which sizes of one product are out of stock; the screen changes at once, and goes back if the save fails. */
  async function saveStock(itemId: string, sizes: string[]) {
    const before = soldOut;
    const next = { ...soldOut };
    if (sizes.length) next[itemId] = sizes;
    else delete next[itemId];
    setSoldOut(next);
    try {
      const res = await fetch("/api/staff/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, soldOut: sizes }),
      });
      if (res.status === 401) return void router.replace("/staff/login");
      if (!res.ok) throw new Error();
      setSoldOut(((await res.json()) as { soldOut: SoldOut }).soldOut);
      setError("");
    } catch {
      setSoldOut(before);
      setError("Le stock n'a pas pu être enregistré. Réessaie.");
    }
  }

  async function logout() {
    await fetch("/api/staff/logout", { method: "POST" });
    router.replace("/staff/login");
  }

  const kpis = useMemo(() => {
    if (!data) return null;
    const weekAgo = loadedAt - 7 * 86400_000;
    return {
      // an unpaid checkout is not an order to prepare
      orders: data.orders.filter((o) => !unpaid(o) && (o.status === "nouvelle" || o.status === "preparation")).length,
      returns: data.returns.filter((r) => r.status === "demandee" || r.status === "recue").length,
      tickets: data.tickets.filter((t) => t.status !== "resolu").length,
      revenue: data.orders
        .filter((o) => !unpaid(o) && o.status !== "annulee" && new Date(o.createdAt).getTime() > weekAgo)
        .reduce((t, o) => t + o.total, 0),
    };
  }, [data, loadedAt]);

  const q = query.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!data || tab === "stock" || tab === "settings") return [];
    const hit = (...s: string[]) => !q || s.join(" ").toLowerCase().includes(q);
    if (tab === "orders")
      return data.orders.filter((o) => (!filter || o.status === filter) && hit(o.id, o.customer.name, o.customer.email, o.lines.map((l) => l.name).join(" ")));
    if (tab === "returns")
      return data.returns.filter((r) => (!filter || r.status === filter) && hit(r.id, r.orderId, r.customer.name, r.itemName));
    return data.tickets.filter((t) => (!filter || t.status === filter) && hit(t.id, t.customer.name, t.subject));
  }, [data, tab, filter, q]);

  return (
    <div className="staff-dash">
      <header className="staff-top">
        <div>
          <p className="staff-eyebrow">Vedette</p>
          <h1>Espace staff</h1>
        </div>
        <div className="staff-top-actions">
          <button type="button" onClick={load}>Actualiser</button>
          <button type="button" onClick={logout}>Déconnexion</button>
        </div>
      </header>

      {data?.weak && (
        <p className="staff-demo" role="alert">
          Sécurité : STAFF_PASSWORD et/ou STAFF_SESSION_SECRET ne sont pas définis, le mot de passe
          par défaut est actif. Configure-les dans Vercel → Settings → Environment Variables.
        </p>
      )}
      {data?.demo && (
        <p className="staff-demo">
          Données de démonstration : aucune base n&apos;est connectée, les changements ne sont pas
          conservés durablement. Connecte une base (Upstash / Vercel KV) pour enregistrer les
          vraies commandes.
        </p>
      )}
      {error && <p className="staff-error" role="alert">{error}</p>}

      {kpis && (
        <section className="staff-kpis">
          <Kpi label="Commandes à traiter" value={String(kpis.orders)} />
          <Kpi label="Retours à traiter" value={String(kpis.returns)} />
          <Kpi label="Tickets ouverts" value={String(kpis.tickets)} />
          <Kpi label="Ventes 7 jours" value={euro(kpis.revenue)} />
        </section>
      )}

      <nav className="staff-tabs" aria-label="Sections">
        {(
          [
            ["orders", "Commandes"],
            ["returns", "Retours"],
            ["tickets", "Assistance"],
            ["stock", "Stock"],
            ["settings", "Réglages"],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            className={tab === k ? "is-active" : undefined}
            onClick={() => {
              setTab(k);
              setFilter("");
              setOpen(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab !== "settings" && <div className="staff-tools">
        <input
          type="search"
          placeholder="Rechercher (nom, e-mail, numéro…)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {tab !== "stock" && (
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrer par statut">
            <option value="">Tous les statuts</option>
            {Object.entries(LABELS[tab]).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        )}
      </div>}

      {!data && !error && <p className="staff-empty">Chargement…</p>}
      {data && tab !== "stock" && tab !== "settings" && rows.length === 0 && <p className="staff-empty">Rien à afficher.</p>}

      {tab === "stock" && (
        <StockPanel query={q} soldOut={soldOut} onChange={saveStock} />
      )}
      {tab === "settings" && (
        <>
          <PushSettings onError={setError} />
          <SettingsPanel onError={setError} />
          <PricesPanel onError={setError} />
        </>
      )}

      <ul className="staff-list">
        {tab === "orders" &&
          (rows as Order[]).map((o) => (
            <Row
              key={o.id}
              id={o.id}
              open={open === o.id}
              onToggle={() => setOpen(open === o.id ? null : o.id)}
              title={`${o.id} · ${o.customer.name}`}
              sub={`${when(o.createdAt)} · ${o.lines.map((l) => `${l.name} (${l.size})`).join(", ")}`}
              right={euro(o.total)}
              badge={
                unpaid(o)
                  ? loadedAt - new Date(o.createdAt).getTime() > ABANDON_AFTER_MS
                    ? { text: "Panier abandonné · non payé", kind: "abandoned" }
                    : { text: "Paiement en cours", kind: "pending" }
                  : undefined
              }
              status={o.status}
              statuses={ORDER_LABEL}
              onStatus={(s) => {
                // Shipping needs a parcel number: ask for it instead of silently saving.
                if (s === "expediee" && !o.tracking) {
                  setOpen(o.id);
                  setNeedTracking(o.id);
                  return;
                }
                setNeedTracking(null);
                patch("orders", o.id, { status: s });
              }}
            >
              <p>{o.customer.email}{o.customer.city ? ` · ${o.customer.city}` : ""}</p>
              <ul className="staff-lines">
                {o.lines.map((l, i) => (
                  <li key={i}>{l.qty} × {l.name} — {l.color}, {l.size} — {euro(l.price * l.qty)}</li>
                ))}
                {o.shipping ? <li>Livraison — {euro(o.shipping)}</li> : null}
              </ul>
              <Shipping
                order={o}
                needTracking={needTracking === o.id}
                onSave={(body) => {
                  if (body.status === "expediee") setNeedTracking(null);
                  patch("orders", o.id, body);
                }}
              />
              <Note value={o.note} onSave={(note) => patch("orders", o.id, { note })} />
            </Row>
          ))}
        {tab === "returns" &&
          (rows as ReturnRequest[]).map((r) => (
            <Row
              key={r.id}
              id={r.id}
              open={open === r.id}
              onToggle={() => setOpen(open === r.id ? null : r.id)}
              title={`${r.id} · ${r.customer.name}`}
              sub={`${when(r.createdAt)} · ${r.itemName} · commande ${r.orderId}`}
              status={r.status}
              statuses={RETURN_LABEL}
              onStatus={(s) => patch("returns", r.id, { status: s })}
            >
              <p>{r.customer.email}</p>
              <p className="staff-quote">« {r.reason} »</p>
              <Note value={r.note} onSave={(note) => patch("returns", r.id, { note })} />
            </Row>
          ))}
        {tab === "tickets" &&
          (rows as Ticket[]).map((t) => (
            <Row
              key={t.id}
              id={t.id}
              open={open === t.id}
              onToggle={() => setOpen(open === t.id ? null : t.id)}
              title={`${t.id} · ${t.subject}`}
              sub={`${when(t.createdAt)} · ${t.customer.name} · ${t.channel}`}
              status={t.status}
              statuses={TICKET_LABEL}
              onStatus={(s) => patch("tickets", t.id, { status: s })}
            >
              <p>{t.customer.email}</p>
              <ul className="staff-thread">
                {t.messages.map((m, i) => (
                  <li key={i} className={m.from === "staff" ? "is-staff" : undefined}>
                    <span>{m.from === "staff" ? "Staff" : t.customer.name} · {when(m.at)}</span>
                    {m.text}
                  </li>
                ))}
              </ul>
              <Reply onSend={(reply) => patch("tickets", t.id, { reply })} />
              <Note value={t.note} onSave={(note) => patch("tickets", t.id, { note })} />
            </Row>
          ))}
      </ul>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="staff-kpi">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function Row({
  id,
  open,
  onToggle,
  title,
  sub,
  right,
  badge,
  status,
  statuses,
  onStatus,
  children,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  title: string;
  sub: string;
  right?: string;
  badge?: { text: string; kind: "abandoned" | "pending" };
  status: string;
  statuses: Record<string, string>;
  onStatus: (s: string) => void;
  children: React.ReactNode;
}) {
  return (
    <li className={`staff-row ${open ? "is-open" : ""}`} data-id={id}>
      <div className="staff-row-head">
        <button type="button" className="staff-row-main" onClick={onToggle} aria-expanded={open}>
          <strong>
            {title}
            {badge && <em className={`staff-badge is-${badge.kind}`}>{badge.text}</em>}
          </strong>
          <span>{sub}</span>
        </button>
        {right && <span className="staff-row-amount">{right}</span>}
        <select
          className={`staff-status is-${status}`}
          value={status}
          onChange={(e) => onStatus(e.target.value)}
          aria-label="Statut"
        >
          {Object.entries(statuses).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      {open && <div className="staff-row-body">{children}</div>}
    </li>
  );
}

function Shipping({ order, onSave, needTracking }: { order: Order; onSave: (b: Record<string, unknown>) => void; needTracking: boolean }) {
  const [carrier, setCarrier] = useState(order.carrier ?? "colissimo");
  const [tracking, setTracking] = useState(order.tracking ?? "");
  const [message, setMessage] = useState(order.message ?? "");
  const url = trackingUrl(carrier, tracking.trim());
  const history = order.history ?? [];
  const markShipped = order.status !== "expediee" && order.status !== "livree";
  return (
    <div className={`staff-ship ${needTracking ? "is-needed" : ""}`}>
      <label>Expédition</label>
      {needTracking && (
        <p className="staff-ship-alert" role="alert">
          Saisis le numéro de colis puis clique sur « Marquer expédiée » : le client pourra suivre son colis.
        </p>
      )}
      <div className="staff-ship-row">
        <select value={carrier} onChange={(e) => setCarrier(e.target.value)} aria-label="Transporteur">
          {CARRIERS.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <input
          autoFocus={needTracking}
          value={tracking}
          onChange={(e) => setTracking(e.target.value)}
          placeholder="N° de colis / de suivi"
          maxLength={40}
          aria-label="Numéro de suivi"
        />
      </div>
      <input
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Message affiché au client (ex. livraison en point relais)"
        maxLength={300}
        aria-label="Message au client"
      />
      <div className="staff-ship-actions">
        <button type="button" onClick={() => onSave({ carrier, tracking, message })}>
          Enregistrer
        </button>
        {markShipped && order.status !== "annulee" && (
          <button
            type="button"
            className="is-primary"
            disabled={!tracking.trim()}
            title={tracking.trim() ? "" : "Renseigne le numéro de suivi"}
            onClick={() => onSave({ carrier, tracking, message, status: "expediee" })}
          >
            Marquer expédiée
          </button>
        )}
        {order.status === "expediee" && (
          <button type="button" className="is-primary" onClick={() => onSave({ status: "livree" })}>
            Marquer livrée
          </button>
        )}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer">
            Ouvrir le suivi {carrierName(carrier)} →
          </a>
        )}
      </div>
      {history.length > 0 && (
        <ol className="staff-ship-history">
          {history.map((h, i) => (
            <li key={i}>
              <strong>{ORDER_LABEL[h.status] ?? h.status}</strong> · {when(h.at)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Note({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <div className="staff-note">
      <label>Note interne</label>
      <textarea value={v} onChange={(e) => setV(e.target.value)} rows={2} maxLength={1000} />
      <button type="button" onClick={() => onSave(v)} disabled={v === value}>
        Enregistrer la note
      </button>
    </div>
  );
}

function Reply({ onSend }: { onSend: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="staff-note">
      <label>Répondre au client</label>
      <textarea value={v} onChange={(e) => setV(e.target.value)} rows={3} maxLength={2000} />
      <button
        type="button"
        onClick={() => {
          onSend(v);
          setV("");
        }}
        disabled={!v.trim()}
      >
        Envoyer la réponse
      </button>
    </div>
  );
}

/** Which products and sizes can be sold. Green = in stock, red = sold out; the shop greys out the red ones and refuses them at payment. */
function StockPanel({
  query,
  soldOut,
  onChange,
}: {
  query: string;
  soldOut: SoldOut;
  onChange: (itemId: string, sizes: string[]) => void;
}) {
  const items = collection.filter((i) => !i.locked && (!query || i.name.toLowerCase().includes(query)));
  const goneCount = collection.filter((i) => !i.locked && i.sizes.every((z) => soldOut[i.id]?.includes(z))).length;
  return (
    <section className="staff-stock" aria-label="Stock des produits">
      <div className="staff-stock-head">
        <p>
          Touche une taille pour la marquer épuisée (rouge) ou de nouveau disponible (vert). Les clients ne
          peuvent plus l&apos;acheter dès que c&apos;est enregistré.
        </p>
        <strong>{goneCount === 0 ? "Tout est disponible" : `${goneCount} produit${goneCount > 1 ? "s" : ""} épuisé${goneCount > 1 ? "s" : ""}`}</strong>
      </div>
      {items.length === 0 && <p className="staff-empty">Aucun produit trouvé.</p>}
      {items.map((it) => {
        const gone = soldOut[it.id] ?? [];
        const all = it.sizes.every((z) => gone.includes(z));
        return (
          <div key={it.id} className={`staff-stock-row ${all ? "is-gone" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumbFor(it.id)} alt="" loading="lazy" />
            <div className="staff-stock-name">
              <strong>{it.name}</strong>
              <span>{all ? "Épuisé" : gone.length ? `${gone.length} taille${gone.length > 1 ? "s" : ""} épuisée${gone.length > 1 ? "s" : ""}` : "Disponible"}</span>
            </div>
            <div className="staff-stock-sizes">
              {it.sizes.map((z) => {
                const isGone = gone.includes(z);
                return (
                  <button
                    key={z}
                    type="button"
                    className={isGone ? "is-gone" : undefined}
                    aria-pressed={isGone}
                    aria-label={`${it.name}, taille ${z} : ${isGone ? "épuisée" : "disponible"}`}
                    onClick={() => onChange(it.id, isGone ? gone.filter((x) => x !== z) : [...gone, z])}
                  >
                    {z}
                  </button>
                );
              })}
              {it.sizes.length > 1 && (
                <button type="button" className="is-all" onClick={() => onChange(it.id, all ? [] : [...it.sizes])}>
                  {all ? "Tout remettre" : "Tout épuisé"}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Shop settings: for now the flat delivery fee, which the shop adds once to every order and sends to Stripe. */
function SettingsPanel({ onError }: { onError: (m: string) => void }) {
  const [fee, setFee] = useState("");
  const [saved, setSaved] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/staff/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { shippingFee?: number } | null) => {
        if (live && typeof d?.shippingFee === "number") {
          setSaved(d.shippingFee);
          setFee(String(d.shippingFee).replace(".", ","));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const value = Number(fee.replace(",", "."));
  const valid = fee.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= 100;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    try {
      const res = await fetch("/api/staff/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shippingFee: value }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "Enregistrement impossible.");
      setSaved(d.shippingFee);
      setFee(String(d.shippingFee).replace(".", ","));
      onError("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="staff-settings" aria-label="Réglages de la boutique">
      <form onSubmit={save}>
        <h2>Frais de livraison</h2>
        <p>
          Montant ajouté <strong>une seule fois à chaque commande</strong>, en plus du prix des articles. Il apparaît
          dans le panier, sur la page de paiement Stripe et dans les e-mails. Mets 0 pour offrir la livraison.
        </p>
        <label htmlFor="shippingFee">Montant (€)</label>
        <div className="staff-settings-row">
          <input
            id="shippingFee"
            inputMode="decimal"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            aria-invalid={!valid}
          />
          <button type="submit" className="is-primary" disabled={!valid || busy || value === saved}>
            {busy ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
        {!valid && fee.trim() !== "" && <p className="staff-settings-warn">Entre un montant entre 0 et 100 €.</p>}
        {saved !== null && (
          <p className="staff-settings-now">
            En vigueur : <strong>{saved > 0 ? euro(saved) : "livraison offerte"}</strong> par commande.
          </p>
        )}
        <p className="staff-settings-note">
          Les commandes déjà passées gardent le montant qu&apos;elles avaient. Un changement s&apos;applique aux
          prochaines commandes.
        </p>
      </form>
    </section>
  );
}

interface PriceItem { id: string; name: string; category: string; price: number }

/** Change the price of any piece. Applies at once on the shop, the basket and Stripe; past orders keep their price. */
function PricesPanel({ onError }: { onError: (m: string) => void }) {
  const [items, setItems] = useState<PriceItem[]>([]);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/staff/prices", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { prices?: Record<string, number>; items?: PriceItem[] } | null) => {
        if (!live || !d) return;
        setItems(d.items ?? []);
        setPrices(d.prices ?? {});
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const current = (it: PriceItem) => prices[it.id] ?? it.price;
  const parse = (v: string) => Number(v.replace(",", "."));

  async function send(it: PriceItem, price: number | null) {
    setBusy(it.id);
    try {
      const res = await fetch("/api/staff/prices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: it.id, price }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? "Enregistrement impossible.");
      setPrices(d.prices);
      setDraft((x) => {
        const rest = { ...x };
        delete rest[it.id];
        return rest;
      });
      onError("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy(null);
    }
  }

  if (items.length === 0) return null;
  return (
    <section className="staff-settings" aria-label="Prix des produits">
      <form onSubmit={(e) => e.preventDefault()}>
        <h2>Prix des produits</h2>
        <p>
          Change le prix d&apos;une pièce : il s&apos;applique tout de suite sur la boutique, dans le panier et sur la
          page de paiement Stripe. Les commandes déjà passées gardent leur prix.
        </p>
        <ul className="staff-prices">
          {items.map((it) => {
            const text = draft[it.id] ?? String(current(it)).replace(".", ",");
            const n = parse(text);
            const valid = text.trim() !== "" && Number.isFinite(n) && n > 0 && n <= 5000;
            const changed = valid && Math.round(n * 100) / 100 !== current(it);
            return (
              <li key={it.id}>
                <div>
                  <strong>{it.name}</strong>
                  <small>
                    {it.category}
                    {prices[it.id] !== undefined ? ` · prix d'origine ${euro(it.price)}` : ""}
                  </small>
                </div>
                <input
                  inputMode="decimal"
                  aria-label={`Prix de ${it.name} en euros`}
                  value={text}
                  onChange={(e) => setDraft((x) => ({ ...x, [it.id]: e.target.value }))}
                  aria-invalid={!valid}
                />
                <button type="button" className="is-primary" disabled={!changed || busy === it.id} onClick={() => send(it, n)}>
                  {busy === it.id ? "…" : "OK"}
                </button>
                {prices[it.id] !== undefined && (
                  <button type="button" disabled={busy === it.id} onClick={() => send(it, null)}>
                    Rétablir
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </form>
    </section>
  );
}
