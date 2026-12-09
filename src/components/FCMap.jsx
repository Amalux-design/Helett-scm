import { useEffect, useRef, useState } from "react";
import { FC_LOCATIONS, FC_COVERAGE_RADIUS_M } from "../data/fcLocations.js";
import { CLUSTERS } from "../data/fcStateMapping.js";

const GREEN = "#2fa86b", AMBER = "#e6a23c", RED = "#e0574f", GREY = "#8a94a6";
// 30+ days green, 10-29 yellow, 0-9 red; undefined = no demand data for that cluster
const toneOf = d => d == null ? GREY : d >= 30 ? GREEN : d >= 10 ? AMBER : RED;
// Keep the map on India: no world-wrapping, no panning off to other countries
const INDIA_BOUNDS = [[5.5, 67.5], [37.5, 98.5]];
// FC → the cluster it belongs to (LIS is judged per cluster, not per FC)
const FC_CLUSTER = {};
Object.entries(CLUSTERS).forEach(([k, c]) => c.fcs.forEach(fc => { FC_CLUSTER[fc] = k; }));

/* ═══════════════════════════════════════════════════════════════
   FC MAP — real Amazon FC locations on an interactive Leaflet map,
   with a 300km coverage circle per FC. Static reference (not tied
   to any SKU's demand) — just "where are the FCs".
   Leaflet is loaded from a CDN at runtime, same pattern this app
   already uses for PapaParse (loadPapa in App.tsx).
═══════════════════════════════════════════════════════════════ */

let leafletPromise = null;
function loadLeaflet() {
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    if (window.L) { resolve(window.L); return; }
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://cdn.jsdelivr.net/npm/leaflet@1.9.3/dist/leaflet.css";
    document.head.appendChild(css);
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/leaflet@1.9.3/dist/leaflet.js";
    script.onload = () => resolve(window.L);
    script.onerror = () => reject(new Error("Leaflet load failed"));
    document.head.appendChild(script);
  });
  return leafletPromise;
}

// Leaflet's own panes/controls default to z-index 400-1000, which floats
// above this app's sticky settings bar (z-index 10) once you scroll past
// it. Pin every Leaflet-internal layer well below the app's own chrome —
// the map only needs to stack within its own card, never above the page.
const ZINDEX_FIX_ID = "fc-map-zindex-fix";
function ensureZIndexFix() {
  if (document.getElementById(ZINDEX_FIX_ID)) return;
  const style = document.createElement("style");
  style.id = ZINDEX_FIX_ID;
  style.textContent = `
    .fc-map-scope .leaflet-pane { z-index: 1; }
    .fc-map-scope .leaflet-tile-pane { z-index: 1; }
    .fc-map-scope .leaflet-overlay-pane { z-index: 2; }
    .fc-map-scope .leaflet-marker-pane { z-index: 3; }
    .fc-map-scope .leaflet-tooltip-pane { z-index: 4; }
    .fc-map-scope .leaflet-popup-pane { z-index: 5; }
    .fc-map-scope .leaflet-top, .fc-map-scope .leaflet-bottom { z-index: 6; }
  `;
  document.head.appendChild(style);
}

function MapCanvas({ height, stockByFc, clusterDays, dark }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const stockRef = useRef(stockByFc);
  stockRef.current = stockByFc;
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let cancelled = false;
    ensureZIndexFix();
    loadLeaflet().then(L => {
      if (cancelled || !containerRef.current || mapRef.current) return;
      const map = L.map(containerRef.current, { zoomSnap: 0.25, minZoom: 4, maxZoom: 9, maxBounds: INDIA_BOUNDS, maxBoundsViscosity: 1, scrollWheelZoom: true, attributionControl: true });
      mapRef.current = map;
      map.fitBounds([[7.5, 68.5], [35.5, 97.5]]);
      // Esri gray canvas: no API key, English labels (drawn as a separate reference layer on top)
      const esri = (name, pane) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${name}/MapServer/tile/{z}/{y}/{x}`, {
        maxZoom: 9, attribution: "Tiles &copy; Esri", ...(pane ? { pane } : {}),
      });
      esri(dark ? "World_Dark_Gray_Base" : "World_Light_Gray_Base").addTo(map);
      esri(dark ? "World_Dark_Gray_Reference" : "World_Light_Gray_Reference").addTo(map);

      layerRef.current = L.layerGroup().addTo(map);
      setReady(true);
    }).catch(e => !cancelled && setErr(e.message));

    return () => {
      cancelled = true;
      if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; }
    };
  }, []);

  // Redraw whenever the SKU's stock changes: a cluster is "local in stock" (green) when any of
  // its FCs holds stock, red when none does; with no SKU data it stays the plain amber reference map.
  useEffect(() => {
    const L = window.L, layer = layerRef.current;
    if (!ready || !L || !layer) return;
    layer.clearLayers();
    const live = !!stockByFc;
    const colorOf = fc => !live ? AMBER : toneOf(clusterDays?.[FC_CLUSTER[fc]]);
    // circles first (background), markers after, so a big circle never steals a marker's clicks
    FC_LOCATIONS.forEach(({ fc, lat, lng }) => {
      const c = colorOf(fc);
      L.circle([lat, lng], { radius: FC_COVERAGE_RADIUS_M, color: c, weight: 1, opacity: 0.8, fillColor: c, fillOpacity: live ? 0.1 : 0.06, interactive: false }).addTo(layer);
    });
    FC_LOCATIONS.forEach(({ fc, lat, lng, label }) => {
      const units = live ? (stockByFc[fc] || 0) : null;
      const bd = colorOf(fc);
      const bg = !live ? "#0c447c" : "#171b21";
      const icon = L.divIcon({
        className: "",
        html: `<div style="background:${bg};color:#fff;font:700 9px/1 -apple-system,system-ui,sans-serif;padding:2px 5px;border-radius:4px;white-space:nowrap;border:1px solid ${bd};box-shadow:0 1px 3px rgba(0,0,0,.4);">${fc}${live ? ` · ${units.toLocaleString("en-IN")}` : ""}</div>`,
        iconSize: null, iconAnchor: [16, 8],
      });
      L.marker([lat, lng], { icon }).addTo(layer)
        .bindPopup(`<b>FC:</b> ${fc}<br><b>Region:</b> ${label}${live ? `<br><b>Stock here:</b> ${units.toLocaleString("en-IN")} units<br><b>${CLUSTERS[FC_CLUSTER[fc]]?.label || "Cluster"} cover:</b> ${clusterDays?.[FC_CLUSTER[fc]] == null ? "no demand data" : isFinite(clusterDays[FC_CLUSTER[fc]]) ? clusterDays[FC_CLUSTER[fc]].toFixed(1) + " days" : "no demand"}` : ""}`);
    });
  }, [ready, stockByFc, clusterDays]);

  if (err) {
    return <div style={{ padding: 20, fontSize: 11, color: "#e0837a" }}>Map failed to load: {err}</div>;
  }
  return <div className="fc-map-scope" ref={containerRef} style={{ width: "100%", height, minHeight: 520, borderRadius: 8, position: "relative", zIndex: 0 }} />;
}

export default function FCMap({ t, stockByFc, clusterDays }) {
  const dark = t.mode === "dark";
  const [enlarged, setEnlarged] = useState(false);

  return (
    <div style={{ position: "relative", height: "100%", minHeight: 520 }}>
      <MapCanvas height="100%" stockByFc={stockByFc} clusterDays={clusterDays} dark={dark} />
      {stockByFc && (
        <div style={{ position: "absolute", left: 8, bottom: 22, zIndex: 20, background: t.surface, border: `1px solid ${t.border2}`, borderRadius: 10, padding: "7px 11px", fontSize: 11, color: t.text2, display: "flex", gap: 12, flexWrap: "wrap", fontFamily: "'Instrument Sans',system-ui,sans-serif", boxShadow: "0 4px 14px rgba(0,0,0,.25)" }}>
          {[[GREEN, "30+ days"], [AMBER, "10–29 days"], [RED, "0–9 days"]].map(([c, l]) => (
            <span key={l}><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: c, marginRight: 5 }} />{l}</span>
          ))}
        </div>
      )}
      <button
        onClick={() => setEnlarged(true)}
        title="Enlarge map"
        style={{
          position: "absolute", top: 8, right: 8, zIndex: 20,
          background: t.surface, border: `1px solid ${t.border2}`, borderRadius: 999,
          height: 32, padding: "0 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", color: t.text,
          fontFamily: "'Instrument Sans',system-ui,sans-serif", display: "inline-flex", alignItems: "center", gap: 6,
        }}
      >⛶ Enlarge</button>

      {enlarged && (
        <div
          onClick={() => setEnlarged(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 2000, background: "rgba(0,0,0,.6)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
          }}
        >
          <div onClick={e => e.stopPropagation()} style={{
            background: t.surface, borderRadius: 12, border: `1px solid ${t.border}`,
            width: "min(1100px, 100%)", maxHeight: "90vh", overflow: "hidden",
            display: "flex", flexDirection: "column",
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", borderBottom: `1px solid ${t.border}` }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: t.text }}>Amazon FC Locations — India</div>
              <button onClick={() => setEnlarged(false)} style={{
                background: "transparent", border: "none", color: t.text3, fontSize: 18, cursor: "pointer", lineHeight: 1,
              }}>✕</button>
            </div>
            <MapCanvas height={640} stockByFc={stockByFc} clusterDays={clusterDays} dark={dark} />
          </div>
        </div>
      )}
    </div>
  );
}
