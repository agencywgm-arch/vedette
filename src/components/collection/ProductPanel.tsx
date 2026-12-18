"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import {
  FIT_FRAMES,
  femmeFolder,
  type CollectionItem,
} from "@/data/collection";
import { useShopStore } from "@/store/useShopStore";
import CabineViewer from "./CabineViewer";
import CabineVideo, { CABINE_VIDEO_VERSION } from "./CabineVideo";
import { prefetchVideo } from "@/lib/prefetch-video";
import { isItemGone, isSizeGone, usePrices, useSoldOut } from "@/lib/use-sold-out";
import CabineCarry from "./CabineCarry";

// Real-cloth curtain (WebGL). Phones and laptops without WebGL keep the CSS one.
const CabineCurtain3D = dynamic(() => import("./CabineCurtain3D"), { ssr: false });

function canUseWebGL() {
  try {
    if ((navigator.hardwareConcurrency ?? 8) <= 2) return false;
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

// Bouton Homme / Femme (vidéos femme : public/cabine/video/<id>-femme.*).
const SHOW_FEMME = true;

function formatPrice(price: number) {
  return `€${price.toFixed(2).replace(".", ",")}`;
}

export default function ProductPanel({
  item,
  onClose,
  onCabineStep,
}: {
  item: CollectionItem;
  onClose: () => void;
  /** Steps to the previous / next piece that has a cabine, without leaving it. */
  onCabineStep?: (direction: -1 | 1) => void;
}) {
  const addToCart = useShopStore((s) => s.addToCart);
  const bundleAccessory = useShopStore((s) => s.bundleAccessory);
  const setBundleAccessory = useShopStore((s) => s.setBundleAccessory);
  const [color, setColor] = useState(item.colors[0]?.name ?? "");
  const [pickedSize, setSize] = useState(item.sizes[1] ?? item.sizes[0] ?? "");
  const [added, setAdded] = useState(false);
  const soldOut = useSoldOut();
  const prices = usePrices();
  const itemGone = isItemGone(soldOut, item.id, item.sizes);
  // if the size picked is gone, show the first one that is still there
  const size = isSizeGone(soldOut, item.id, pickedSize)
    ? (item.sizes.find((z) => !isSizeGone(soldOut, item.id, z)) ?? pickedSize)
    : pickedSize;
  const sizeGone = isSizeGone(soldOut, item.id, size);
  const [cabineOpen, setCabineOpenRaw] = useState(false);
  const [curtainDone, setCurtainDone] = useState(false);
  const [curtain3d, setCurtain3d] = useState(false);
  const [curtainReady, setCurtainReady] = useState(false);
  // Every entry into the cabine replays the curtain.
  const setCabineOpen = (v: boolean) => {
    if (v) {
      // decided before the first paint of the curtain: choosing it after mount
      // drew the CSS curtain first and then the 3D one, so it opened twice
      setCurtain3d(canUseWebGL());
      setCurtainDone(false);
      setCurtainReady(false);
    }
    setCabineOpenRaw(v);
  };
  // The curtain is removed once its own animation has had time to finish, counted
  // from when it actually starts (the 3D one only starts once its texture is in),
  // so a slow load never cuts it off mid-way. A hard cap covers a browser that
  // never starts it at all.
  useEffect(() => {
    if (!cabineOpen || curtainDone) return;
    const wait = curtain3d ? (curtainReady ? 2000 : 6000) : 2000;
    const id = window.setTimeout(() => setCurtainDone(true), wait);
    return () => window.clearTimeout(id);
  }, [cabineOpen, curtainDone, curtain3d, curtainReady]);
  const [gender, setGender] = useState<"homme" | "femme">("homme");
  // the Femme clip is mounted (loaded, hidden) shortly after the cabine opens,
  // so the Homme/Femme switch only flips which one is shown
  const [femmeMounted, setFemmeMounted] = useState(false);
  useEffect(() => {
    if (!cabineOpen) {
      setFemmeMounted(false);
      return;
    }
    const id = window.setTimeout(() => setFemmeMounted(true), 700);
    return () => window.clearTimeout(id);
  }, [cabineOpen, item.id]);
  const isFemme = SHOW_FEMME && gender === "femme" && !!item.femme;
  // Both clips are fetched while the customer is still looking at the piece, so
  // the cabine opens at once and the Femme button flips without a wait.
  useEffect(() => {
    if (!item.cabineVideo) return;
    const id = window.setTimeout(() => {
      prefetchVideo(item.cabineVideo as string, CABINE_VIDEO_VERSION);
      if (SHOW_FEMME && item.femme) prefetchVideo(`${item.cabineVideo}-femme`, CABINE_VIDEO_VERSION);
    }, 500);
    return () => window.clearTimeout(id);
  }, [item.id, item.cabineVideo, item.femme]);
  return (
    <>
    <aside className="shop-panel">
      <button type="button" className="shop-panel-close" onClick={onClose} aria-label="Fermer">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>

      {/* The wrappers do nothing on desktop, where the sheet stacks. On a phone
          they let the title sit beside the price and the two pickers share one
          row, which is most of what makes the sheet short enough there. */}
      <div className="shop-panel-head">
        <h2 className="shop-panel-title">{item.name}</h2>
        <p className="shop-panel-price">{formatPrice(prices[item.id] ?? item.price)}</p>
      </div>
      <hr className="shop-panel-rule" />
      <p className="shop-panel-desc">{item.description}</p>

      <div className="shop-panel-fields">
        <div className="shop-panel-field">
          <p className="shop-panel-label">Couleurs</p>
          <div className="shop-swatches">
            {item.colors.map((c) => (
              <button
                key={c.name}
                type="button"
                title={c.name}
                aria-label={c.name}
                aria-pressed={color === c.name}
                className={`shop-swatch ${color === c.name ? "is-active" : ""}`}
                style={{ background: c.hex }}
                onClick={() => setColor(c.name)}
              />
            ))}
          </div>
        </div>

        <div className="shop-panel-field">
          <p className="shop-panel-label">Tailles</p>
          <div className="shop-sizes">
            {item.sizes.map((s) => {
              const gone = isSizeGone(soldOut, item.id, s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={size === s}
                  aria-disabled={gone || undefined}
                  title={gone ? `${s} — épuisé` : undefined}
                  className={`shop-size ${size === s ? "is-active" : ""} ${gone ? "is-gone" : ""}`}
                  onClick={() => !gone && setSize(s)}
                >
                  {s}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {item.accessory && (
        <label className="shop-accessory-toggle">
          <input
            type="checkbox"
            checked={bundleAccessory}
            onChange={(e) => setBundleAccessory(e.target.checked)}
          />
          + {item.accessory.name.toUpperCase()} (offerte)
        </label>
      )}

      {itemGone && <p className="shop-soldout" role="status">Épuisé pour le moment</p>}
      <button
        type="button"
        className="shop-cta"
        disabled={itemGone || sizeGone}
        onClick={() => {
          if (itemGone || sizeGone) return;
          addToCart({ itemId: item.id, color, size });
          setAdded(true);
          window.setTimeout(() => setAdded(false), 1800);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 8h12l-1 12H7L6 8z" />
          <path d="M9 8V6a3 3 0 016 0v2" />
        </svg>
        {itemGone ? "Épuisé" : added ? "Ajouté au panier" : "Ajouter au panier"}
      </button>

      {item.cabine && (
        <button
          type="button"
          className="shop-cta shop-cta-cabine"
          onClick={() => setCabineOpen(true)}
        >
          Essayer en cabine
        </button>
      )}
    </aside>

    {cabineOpen && item.cabine && (
      <div
        className="shop-cabine-overlay"
        onClick={() => setCabineOpen(false)}
        role="button"
        tabIndex={-1}
        aria-label="Fermer la cabine"
      >
        {/* The fitting-room curtain: closed on arrival, then drawn aside. */}
        {!curtainDone && (
          <div className="cabine-curtains" aria-hidden="true">
            {curtain3d ? (
              <>
                {!curtainReady && <div className="cabine-curtain-ph" />}
                <CabineCurtain3D
                  onReady={() => requestAnimationFrame(() => requestAnimationFrame(() => setCurtainReady(true)))}
                />
              </>
            ) : (
              <>
                <div className="cabine-curtain cabine-curtain-l" />
                <div className="cabine-curtain cabine-curtain-r" />
                <div className="cabine-logo-half cabine-logo-l">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo-white.png" alt="" draggable={false} decoding="sync" />
                </div>
                <div className="cabine-logo-half cabine-logo-r">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo-white.png" alt="" draggable={false} decoding="sync" />
                </div>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          className="shop-cabine-close"
          onClick={(e) => {
            e.stopPropagation();
            setCabineOpen(false);
          }}
          aria-label="Fermer la cabine"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        {item.carryStyles ? (
          <CabineCarry
            base={item.cabine}
            folder={`/cabine/carry/${item.id}`}
            styles={item.carryStyles}
            label={item.name}
          />
        ) : item.cabineVideo ? (
          <>
            {[false, true].map((fem) => {
              if (fem && !(SHOW_FEMME && item.femme && (femmeMounted || isFemme))) return null;
              const on = fem === isFemme;
              const name = `${item.name} — ${fem ? "Femme" : "Homme"}`;
              return (
                <CabineVideo
                  key={`${item.id}-${fem ? "f" : "h"}`}
                  src={fem ? `${item.cabineVideo}-femme` : (item.cabineVideo as string)}
                  label={name}
                  active={on}
                  fallback={
                    <CabineViewer
                      base={fem ? femmeFolder(item.id) : (item.cabine as string)}
                      frames={fem ? FIT_FRAMES : undefined}
                      label={name}
                    />
                  }
                />
              );
            })}
          </>
        ) : (
          <CabineViewer
            base={isFemme ? femmeFolder(item.id) : item.cabine}
            frames={isFemme ? FIT_FRAMES : undefined}
            label={`${item.name} — ${isFemme ? "Femme" : "Homme"}`}
          />
        )}
        {SHOW_FEMME && item.femme && (
          <div
            className="shop-cabine-morphs shop-cabine-gender"
            onClick={(e) => e.stopPropagation()}
            role="group"
            aria-label="Mannequin"
          >
            {(["homme", "femme"] as const).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={gender === g}
                className={gender === g ? "is-active" : undefined}
                onClick={() => setGender(g)}
              >
                {g === "homme" ? "Homme" : "Femme"}
              </button>
            ))}
          </div>
        )}
        <div className="shop-cabine-pieces" onClick={(e) => e.stopPropagation()}>
          {onCabineStep && (
            <button
              type="button"
              className="shop-cabine-piece-btn"
              onClick={() => onCabineStep(-1)}
              aria-label="Pièce précédente"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
          )}
          <p className="shop-cabine-caption">{item.name}</p>
          {onCabineStep && (
            <button
              type="button"
              className="shop-cabine-piece-btn"
              onClick={() => onCabineStep(1)}
              aria-label="Pièce suivante"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          )}
        </div>
      </div>
    )}

    </>
  );
}
