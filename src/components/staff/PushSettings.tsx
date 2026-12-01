"use client";

import { useCallback, useEffect, useState } from "react";

type State = "loading" | "unsupported" | "install" | "denied" | "off" | "on";
interface Device {
  label: string;
  since: string;
  tail: string;
}

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const deviceName = () => {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Appareil";
};
function keyBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const when = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });

async function registration() {
  return navigator.serviceWorker.register("/staff-sw.js", { scope: "/staff/" }).then(() => navigator.serviceWorker.ready);
}

/** Turns phone / computer notifications on for the person using this device. */
export default function PushSettings({ onError }: { onError: (m: string) => void }) {
  const [state, setState] = useState<State>("loading");
  const [devices, setDevices] = useState<Device[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const refresh = useCallback(async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      // iPhones only offer notifications once the site is on the home screen
      setState(isIos() && !isInstalled() ? "install" : "unsupported");
      return;
    }
    if (isIos() && !isInstalled()) return setState("install");
    try {
      const info = await fetch("/api/staff/push", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
      setDevices(info?.devices ?? []);
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/staff/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub && Notification.permission === "granted") {
        // keeps the server's list in step if it ever lost this device
        await fetch("/api/staff/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON(), label: deviceName() }),
        }).catch(() => {});
        setState("on");
      } else setState("off");
    } catch {
      setState("off");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, [refresh]);

  async function enable() {
    setBusy(true);
    setNote("");
    onError("");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return;
      }
      const info = (await fetch("/api/staff/push", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as { publicKey?: string } | null;
      if (!info?.publicKey) throw new Error("Le serveur n'a pas répondu.");
      const reg = await registration();
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.publicKey) as BufferSource }));
      const res = await fetch("/api/staff/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), label: deviceName() }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Enregistrement impossible.");
      setNote("Activé. Envoie une notification de test pour vérifier.");
      await refresh();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Activation impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setNote("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/staff/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/staff/push", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => {});
        await sub.unsubscribe();
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setNote("");
    try {
      const r = (await fetch("/api/staff/push/test", { method: "POST" }).then((x) => x.json())) as { sent?: number; failed?: number };
      setNote(
        r.sent
          ? `Notification envoyée à ${r.sent} appareil${r.sent > 1 ? "s" : ""}. Elle doit arriver dans quelques secondes.`
          : "Rien n'a pu être envoyé. Désactive puis réactive les notifications sur cet appareil.",
      );
    } catch {
      setNote("Le test a échoué. Réessaie.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="staff-settings staff-push" aria-label="Notifications">
      <div className="staff-push-box">
        <h2>Notifications</h2>
        <p>
          Reçois une alerte sur ce téléphone ou cet ordinateur à chaque <strong>nouvelle commande payée</strong>, demande de
          retour ou message d&apos;assistance, même quand le site est fermé.
        </p>

        {state === "loading" && <p>Vérification…</p>}
        {state === "unsupported" && (
          <p className="staff-settings-warn">Ce navigateur ne gère pas les notifications. Essaie Chrome, Edge, Firefox ou Safari à jour.</p>
        )}
        {state === "install" && (
          <ol className="staff-push-steps">
            <li>Ouvre cette page dans <strong>Safari</strong>.</li>
            <li>Touche le bouton <strong>Partager</strong> (le carré avec une flèche vers le haut).</li>
            <li>Choisis <strong>« Sur l&apos;écran d&apos;accueil »</strong>, puis <strong>Ajouter</strong>.</li>
            <li>Ouvre <strong>Vedette Staff</strong> depuis l&apos;écran d&apos;accueil, va dans Réglages et reviens ici.</li>
          </ol>
        )}
        {state === "denied" && (
          <p className="staff-settings-warn">
            Les notifications sont bloquées pour ce site. Autorise-les dans les réglages de ton navigateur (ou de l&apos;iPhone :
            Réglages → Notifications → Vedette Staff), puis reviens ici.
          </p>
        )}
        {state === "off" && (
          <button type="button" className="is-primary" onClick={enable} disabled={busy}>
            {busy ? "Activation…" : "Activer sur cet appareil"}
          </button>
        )}
        {state === "on" && (
          <>
            <p className="staff-push-on">✓ Activées sur cet appareil</p>
            <div className="staff-push-actions">
              <button type="button" className="is-primary" onClick={test} disabled={busy}>Envoyer un test</button>
              <button type="button" onClick={disable} disabled={busy}>Désactiver ici</button>
            </div>
          </>
        )}
        {note && <p className="staff-settings-now" role="status">{note}</p>}

        {devices.length > 0 && (
          <div className="staff-push-devices">
            <h3>Appareils prévenus ({devices.length})</h3>
            <ul>
              {devices.map((d) => (
                <li key={d.tail}>{d.label || "Appareil"} · depuis le {when(d.since)}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="staff-settings-note">
          Chaque personne doit activer les notifications sur son propre appareil, une seule fois.
        </p>
      </div>
    </section>
  );
}
