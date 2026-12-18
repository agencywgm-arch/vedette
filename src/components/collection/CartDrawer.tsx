"use client";

import { usePrices } from "@/lib/use-sold-out";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { collection } from "@/data/collection";
import { useShopStore } from "@/store/useShopStore";
import { useModal } from "@/lib/use-modal";
import { rememberOrder } from "./OrderTracker";

const euro = (n: number) => `${n.toFixed(2).replace(".", ",")} €`;

export default function CartDrawer({ onClose }: { onClose: () => void }) {
  const panel = useModal<HTMLElement>(onClose);
  const cart = useShopStore((s) => s.cart);
  const removeFromCart = useShopStore((s) => s.removeFromCart);
  const clearCart = useShopStore((s) => s.clearCart);
  const [form, setForm] = useState({ name: "", email: "", city: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  // delivery fee set by the team; read each time the basket opens
  const [shippingFee, setShippingFee] = useState(10);
  useEffect(() => {
    let live = true;
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { shippingFee?: number } | null) => {
        if (live && typeof d?.shippingFee === "number") setShippingFee(d.shippingFee);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const prices = usePrices();
  const lines = cart.flatMap((l, index) => {
    const item = collection.find((c) => c.id === l.itemId);
    return item ? [{ ...l, index, item }] : [];
  });
  const total = lines.reduce((t, l) => t + (prices[l.item.id] ?? l.item.price), 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify({
        customer: form,
        lines: lines.map((l) => ({ itemId: l.itemId, color: l.color, size: l.size, qty: 1 })),
      });
      const headers = { "Content-Type": "application/json" };
      // Card payment first; if the shop has no payment account connected yet, the
      // order is simply recorded and the team follows up by e-mail.
      const pay = await fetch("/api/checkout", { method: "POST", headers, body: payload });
      const paid = await pay.json();
      if (pay.ok && paid.url) {
        rememberOrder(paid.id, form.email.trim());
        window.location.href = paid.url;
        return;
      }
      if (paid.error !== "stripe_not_configured") throw new Error(paid.error ?? "Erreur");
      const res = await fetch("/api/orders", { method: "POST", headers, body: payload });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erreur");
      rememberOrder(data.id, form.email.trim());
      setDone(data.id);
      clearCart();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  // Rendered on <body>: inside the room it sat beneath the wall hotspots.
  return createPortal(
    <div className="shop-drawer-backdrop" onClick={onClose}>
      <aside
        ref={panel}
        tabIndex={-1}
        className="shop-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Panier"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="shop-drawer-close" onClick={onClose} aria-label="Fermer">
          ×
        </button>
        <h2>Panier</h2>
        {done ? (
          <p className="shop-drawer-ok">
            Commande <strong>{done}</strong> enregistrée. Notre équipe te contacte par e-mail pour
            le paiement et l&apos;expédition. Tu peux suivre son statut à tout moment depuis{" "}
            <em>Aide → Suivi</em>, avec ton numéro de commande et ton e-mail.
          </p>
        ) : lines.length === 0 ? (
          <p className="shop-drawer-empty">Ton panier est vide.</p>
        ) : (
          <form onSubmit={submit}>
            <ul className="shop-drawer-lines">
              {lines.map((l) => (
                <li key={l.index}>
                  <span>
                    {l.item.name}
                    <small>
                      {l.color} · {l.size}
                    </small>
                  </span>
                  <span>{euro((prices[l.item.id] ?? l.item.price))}</span>
                  <button type="button" onClick={() => removeFromCart(l.index)} aria-label="Retirer">
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <p className="shop-drawer-total">
              Sous-total <strong>{euro(total)}</strong>
            </p>
            <p className="shop-drawer-total">
              Livraison <strong>{shippingFee > 0 ? euro(shippingFee) : "Offerte"}</strong>
            </p>
            <p className="shop-drawer-total">
              Total <strong>{euro(total + shippingFee)}</strong>
            </p>
            <input required placeholder="Nom complet" value={form.name} maxLength={80}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input required type="email" placeholder="E-mail" value={form.email} maxLength={200}
              onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input placeholder="Ville" value={form.city} maxLength={80}
              onChange={(e) => setForm({ ...form, city: e.target.value })} />
            {error && <p className="shop-drawer-error" role="alert">{error}</p>}
            <button className="shop-cta" disabled={busy}>
              {busy ? "Un instant…" : "Valider la commande"}
            </button>
          </form>
        )}
      </aside>
    </div>,
    document.body,
  );
}
