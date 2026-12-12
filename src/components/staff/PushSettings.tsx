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

/** Gives up on a step that never answers, so the screen can say which one instead of spinning forever. */
function limit<T>(work: Promise<T>, ms: number, step: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error(`L'étape « ${step} » ne répond pas. Ferme l'application, rouvre-la et réessaie.`)), ms);
    work.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function api<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; data: T | null }> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), 12_000);
  try {
    const res = await fetch(path, { cache: "no-store", ...init, signal: ctl.signal });
    return { ok: res.ok, data: (await res.json().catch(() => null)) as T | null };
  } catch {
    return { ok: false, data: null };
  } finally {
    window.clearTimeout(t);
  }
}

/**
 * The notification worker. Registered for the whole site and waited for through its own state, not through
 * `serviceWorker.ready`: that one only answers for pages inside the worker's scope, and Safari on iPhone never
 * answers for the dashboard (/staff) when the scope is /staff/ — the spinner then ran forever.
 */
async function worker(): Promise<ServiceWorkerRegistration> {
  const old = (await navigator.serviceWorker.getRegistrations()).filter((r) => new URL(r.scope).pathname === "/staff/");
  await Promise.all(old.map((r) => r.unregister().catch(() => false)));
  const reg = await navigator.serviceWorker.register("/staff-sw.js", { scope: "/" });
  if (reg.active) return reg;
  const w = reg.installing ?? reg.waiting;
  if (!w) return reg;
  await new Promise<void>((resolve) => {
    if (w.state === "activated") return resolve();
    w.addEventListener("statechange", () => w.state === "activated" && resolve());
  });
  return reg;
}
const current = async () => (await navigator.serviceWorker.getRegistrations()).find((r) => new URL(r.scope).pathname === "/");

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
      const info = await api<{ devices?: Device[] }>("/api/staff/push");
      setDevices(info.data?.devices ?? []);
      if (Notification.permission === "denied") return setState("denied");
      const reg = await limit(current(), 6000, "lecture de l'appareil");
      const sub = await limit(Promise.resolve(reg?.pushManager.getSubscription()), 6000, "lecture de l'abonnement");
      if (sub && Notification.permission === "granted") {
        // keeps the server's list in step if it ever lost this device
        await api("/api/staff/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON(), label: deviceName() }),
        });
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
      const info = await api<{ publicKey?: string; error?: string }>("/api/staff/push");
      if (!info.data?.publicKey) throw new Error(info.ok ? "Le serveur n'a pas donné sa clé." : "Le serveur ne répond pas. Vérifie ta connexion et réessaie.");
      const reg = await limit(worker(), 15_000, "installation du service de notifications");
      const sub =
        (await limit(reg.pushManager.getSubscription(), 8000, "lecture de l'abonnement")) ??
        (await limit(
          reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.data.publicKey) as BufferSource }),
          20_000,
          "inscription aux notifications",
        ));
      const res = await api<{ error?: string }>("/api/staff/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), label: deviceName() }),
      });
      if (!res.ok) throw new Error(res.data?.error ?? "Enregistrement impossible. Réessaie.");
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
      const reg = await limit(current(), 6000, "lecture de l'appareil");
      const sub = await limit(Promise.resolve(reg?.pushManager.getSubscription()), 6000, "lecture de l'abonnement");
      if (sub) {
        await api("/api/staff/push", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe().catch(() => false);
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
      const r = (await api<{ sent?: number; failed?: number }>("/api/staff/push/test", { method: "POST" })).data ?? {};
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
