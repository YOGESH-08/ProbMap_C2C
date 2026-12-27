import { CATEGORIES, CATEGORY_KEYS, type Category, type Hotspot } from "@fixmyjilla/shared";
import maplibregl, { type GeoJSONSource, type Map as MapLibre } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { animate } from "motion/react";
import { useEffect, useRef, useState } from "react";

export interface MapPoint {
  id: string;
  title: string;
  category: Category;
  status: string;
  lat: number;
  lng: number;
}

interface Props {
  points?: MapPoint[];
  hotspots?: Hotspot[];
  center?: { lat: number; lng: number };
  zoom?: number;
  onSelect?: (id: string) => void;
  /** Turns the map into a location picker. */
  onPick?: (at: { lat: number; lng: number }) => void;
  picked?: { lat: number; lng: number } | null;
  /** Ringed on the map, e.g. the report being pointed at in the list. */
  highlight?: { lat: number; lng: number } | null;
  className?: string;
}

const CHENNAI = { lat: 13.045, lng: 80.232 };
const STYLES = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const currentStyle = () => (document.documentElement.dataset.theme === "dark" ? STYLES.dark : STYLES.light);

/** Draws the survey mark for one category as a map icon. */
function markImage(color: string) {
  const size = 48;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const cross = () => {
    g.beginPath();
    g.arc(24, 24, 16, 0, Math.PI * 2);
    g.moveTo(16, 16);
    g.lineTo(32, 32);
    g.moveTo(32, 16);
    g.lineTo(16, 32);
    g.stroke();
  };
  g.lineCap = "round";
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(24, 24, 20, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 5;
  cross();
  return g.getImageData(0, 0, size, size);
}

const pointsGeo = (points: MapPoint[]) => ({
  type: "FeatureCollection" as const,
  features: points.map((p) => ({
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
    properties: { id: p.id, title: p.title, category: p.category, resolved: p.status === "resolved" },
  })),
});

const hotspotGeo = (spots: Hotspot[]) => ({
  type: "FeatureCollection" as const,
  features: spots.map((h) => {
    const ring = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return [
        h.lng + (Math.cos(a) * h.radiusM) / (111_320 * Math.cos((h.lat * Math.PI) / 180)),
        h.lat + (Math.sin(a) * h.radiusM) / 111_320,
      ];
    });
    return { type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [ring] }, properties: {} };
  }),
});

const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Drops the marks onto the map once. These are paint properties, so the GPU does it without a re-layout. */
function dropMarks(m: MapLibre) {
  if (lessMotion()) return;
  animate(0, 1, {
    type: "spring", stiffness: 170, damping: 14,
    onUpdate: (v) => {
      if (!m.getLayer("marks")) return;
      m.setPaintProperty("marks", "icon-translate", [0, (v - 1) * 46]);
      m.setPaintProperty("clusters", "circle-translate", [0, (v - 1) * 46]);
      m.setPaintProperty("cluster-count", "text-translate", [0, (v - 1) * 46]);
    },
  });
}

const NONE: never[] = [];

export function IssueMap({ points = NONE, hotspots = NONE, center, zoom = 11.3, onSelect, onPick, picked, highlight, className = "" }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [styleVersion, setStyleVersion] = useState(0);
  const dropped = useRef(false);
  const [failed, setFailed] = useState(false);
  const handlers = useRef({ onSelect, onPick });
  useEffect(() => {
    handlers.current = { onSelect, onPick };
  });
  const start = useRef({ center: center ?? CHENNAI, zoom });

  useEffect(() => {
    let m: MapLibre;
    try {
      m = new maplibregl.Map({ container: box.current!, style: currentStyle(), center: start.current.center, zoom: start.current.zoom, attributionControl: { compact: true } });
    } catch {
      setFailed(true);
      return;
    }
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    // Switching theme swaps the whole style, which drops our layers, so they are added on every style load.
    m.on("style.load", () => {
      for (const c of CATEGORY_KEYS) m.addImage(`mark-${c}`, markImage(CATEGORIES[c].color), { pixelRatio: 2 });
      m.addSource("hotspots", { type: "geojson", data: hotspotGeo([]) });
      m.addLayer({ id: "hotspots", type: "fill", source: "hotspots", paint: { "fill-color": "#c4176a", "fill-opacity": 0.13 } });
      m.addLayer({ id: "hotspots-edge", type: "line", source: "hotspots", paint: { "line-color": "#c4176a", "line-width": 2, "line-dasharray": [2, 1.5] } });
      m.addSource("issues", { type: "geojson", data: pointsGeo([]), cluster: true, clusterRadius: 42, clusterMaxZoom: 14 });
      m.addLayer({
        id: "clusters", type: "circle", source: "issues", filter: ["has", "point_count"],
        paint: { "circle-color": "#1b2430", "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 30, 23], "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
      });
      m.addLayer({
        id: "cluster-count", type: "symbol", source: "issues", filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 13 },
        paint: { "text-color": "#fff" },
      });
      m.addLayer({
        id: "marks", type: "symbol", source: "issues", filter: ["!", ["has", "point_count"]],
        layout: { "icon-image": ["concat", "mark-", ["get", "category"]], "icon-size": 1.1, "icon-allow-overlap": true },
        paint: { "icon-opacity": ["case", ["get", "resolved"], 0.4, 1] },
      });
      setMap(m);
      setStyleVersion((v) => v + 1);
    });
    m.on("click", (e) => {
      if (handlers.current.onPick) return handlers.current.onPick({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      if (!m.getLayer("marks")) return;
      const [hit] = m.queryRenderedFeatures(e.point, { layers: ["marks", "clusters"] });
      if (!hit) return;
      if (hit.layer.id === "marks") return handlers.current.onSelect?.(String(hit.properties.id));
      const at = (hit.geometry as unknown as { coordinates: [number, number] }).coordinates;
      void (m.getSource("issues") as GeoJSONSource).getClusterExpansionZoom(Number(hit.properties.cluster_id)).then((z) => m.easeTo({ center: at, zoom: z + 0.5 }));
    });
    for (const layer of ["marks", "clusters"]) {
      m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
    }
    const theme = new MutationObserver(() => m.setStyle(currentStyle(), { diff: false }));
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => {
      theme.disconnect();
      m.remove();
    };
  }, []);

  useEffect(() => {
    (map?.getSource("issues") as GeoJSONSource | undefined)?.setData(pointsGeo(points));
    if (map && points.length > 1 && !dropped.current) {
      dropped.current = true;
      dropMarks(map);
    }
  }, [map, points, styleVersion]);
  useEffect(() => {
    (map?.getSource("hotspots") as GeoJSONSource | undefined)?.setData(hotspotGeo(hotspots));
  }, [map, hotspots, styleVersion]);
  useEffect(() => {
    if (map && center) map.easeTo({ center, zoom: Math.max(map.getZoom(), zoom) });
  }, [map, center, zoom]);
  useEffect(() => {
    if (!map || !picked) return;
    const pin = new maplibregl.Marker({ color: "#c4176a" }).setLngLat(picked).addTo(map);
    // MapLibre positions the marker element itself, so only the drawing inside it is moved.
    const art = pin.getElement().querySelector("svg");
    const fall = art && !lessMotion() ? animate(art, { y: [-70, 0] }, { type: "spring", stiffness: 420, damping: 15 }) : null;
    return () => {
      fall?.stop();
      pin.remove();
    };
  }, [map, picked]);

  useEffect(() => {
    if (!map || !highlight) return;
    const element = Object.assign(document.createElement("div"), { className: "ping" });
    const ring = new maplibregl.Marker({ element }).setLngLat(highlight).addTo(map);
    return () => void ring.remove();
  }, [map, highlight]);

  if (failed) return <div className={`grid place-items-center bg-line p-6 text-center text-muted ${className}`}>This browser cannot draw the map. The list has every report.</div>;
  // MapLibre sets `position: relative` on its own element, so the caller's classes go on a wrapper.
  return <div className={className}><div ref={box} role="region" aria-label="Map of reports" className="h-full" /></div>;
}
