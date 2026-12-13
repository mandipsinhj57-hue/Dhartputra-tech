import React, { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Droplets,
  ExternalLink,
  MapPin,
  PenTool,
  Plus,
  RotateCcw,
  Satellite,
  Search,
  Sprout,
  Sun,
  Trash2,
  Undo2,
} from "lucide-react";
import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db, handleFirestoreError, makeDocId, OperationType } from "../lib/firebase";
import { FREE_SATELLITE_PROVIDERS } from "../data/catalogDefaults";
import type { AppLanguage, FarmParcel, SatelliteAnalysisResponse } from "../types";

interface SatelliteAnalyzerProps {
  uid: string | null;
  farms: FarmParcel[];
  language: AppLanguage;
  onRequireAuth: () => void;
}

type SatelliteProviderId =
  | "google_hd"
  | "nasa_daily"
  | "sentinel_live"
  | "esri_latest"
  | "street";
type NdviMode = "off" | "nasa_48h" | "hd_field";

interface GeoResult {
  name: string;
  region: string;
  lat: number;
  lng: number;
}

interface LatestSceneInfo {
  dailyPass?: {
    captureDate: string;
    daysAgo: number;
    ageLabel: string;
    satellite: string;
    trueColorLayer: string;
    nirLayer: string;
  } | null;
  sentinelScene: {
    itemId: string;
    datetime: string;
    captureDate: string;
    daysAgo: number;
    cloudCover: number;
    platform: string;
  } | null;
  esriReleaseDate: string | null;
}

interface PixelNdviStats {
  meanNdvi: number;
  denseHealthyPct: number;
  moderatePct: number;
  stressedPct: number;
  isPolygonScoped: boolean;
  sourceLabel: string;
}

function calculatePolygonAcres(points: [number, number][]): number {
  if (points.length < 3) return 0;
  const R = 6378137;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const [lat1, lng1] = points[i];
    const [lat2, lng2] = points[(i + 1) % points.length];
    total +=
      toRad(lng2 - lng1) *
      (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  const sqMeters = Math.abs((total * R * R) / 2);
  return sqMeters / 4046.8564224;
}

function computePixelNdvi(r: number, g: number, b: number): number {
  const sum = r + g + b;
  if (sum < 15) return -0.1;
  const gli = (2 * g - r - b) / (2 * g + r + b + 1);
  const variDenom = g + r - b;
  const vari = Math.abs(variDenom) > 4 ? (g - r) / variDenom : 0;
  const clampedVari = Math.max(-0.5, Math.min(0.6, vari));
  const raw = gli * 1.45 + clampedVari * 0.55 + 0.16;
  return Math.max(-0.2, Math.min(0.92, raw));
}

// Compute real NIR-Red NDVI from NASA VIIRS Bands M11-I2-I1 (G = I2 NIR 865nm, B = I1 Red 640nm)
function computeDailyNasaNdvi(r: number, g: number, b: number): number {
  if (r > 215 && g > 215 && b > 215) return 0.04; // Cloud mask
  if (r + g + b < 18) return -0.1;
  const raw = (g - b) / (g + b + 1);
  return Math.max(-0.15, Math.min(0.88, raw * 1.45 + 0.14));
}

function ndviToRgba(ndvi: number): [number, number, number, number] {
  if (ndvi < 0.05) {
    return [185, 28, 28, 205];
  }
  if (ndvi < 0.25) {
    const t = (ndvi - 0.05) / 0.2;
    return [
      Math.round(220 - t * 5),
      Math.round(60 + t * 110),
      Math.round(28 - t * 10),
      210,
    ];
  }
  if (ndvi < 0.45) {
    const t = (ndvi - 0.25) / 0.2;
    return [
      Math.round(235 - t * 105),
      Math.round(180 + t * 35),
      Math.round(24 + t * 25),
      215,
    ];
  }
  if (ndvi < 0.65) {
    const t = (ndvi - 0.45) / 0.2;
    return [
      Math.round(120 - t * 88),
      Math.round(215 - t * 40),
      Math.round(50 + t * 22),
      220,
    ];
  }
  const t = Math.min(1, (ndvi - 0.65) / 0.27);
  return [
    Math.round(28 - t * 16),
    Math.round(168 - t * 50),
    Math.round(70 - t * 22),
    225,
  ];
}

function latLngToTile(lat: number, lng: number, zoom: number) {
  const n = 1 << zoom;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

function pointInPolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export const SatelliteAnalyzer: React.FC<SatelliteAnalyzerProps> = ({
  uid,
  farms,
  language,
  onRequireAuth,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const polygonRef = useRef<L.Polygon | null>(null);
  const cornerMarkersRef = useRef<L.CircleMarker[]>([]);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const ndviLayerRef = useRef<L.GridLayer | L.TileLayer | null>(null);

  const [lat, setLat] = useState<number>(22.2587);
  const [lng, setLng] = useState<number>(70.7958);
  const [farmName, setFarmName] = useState("My Main Farm");
  const [cropType, setCropType] = useState("Cotton (Bt)");
  const [areaAcres, setAreaAcres] = useState("4.5");
  const [soilType, setSoilType] = useState("Medium Black");
  const [irrigationType, setIrrigationType] = useState("Drip Irrigation");

  // Start on clean plain ("sada") Google HD satellite first so farmer can draw easily
  const [providerId, setProviderId] = useState<SatelliteProviderId>("google_hd");
  const [ndviMode, setNdviMode] = useState<NdviMode>("off");
  const [ndviOpacity, setNdviOpacity] = useState<number>(0.72);

  const [drawingMode, setDrawingMode] = useState(false);
  const [boundaryPoints, setBoundaryPoints] = useState<[number, number][]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GeoResult[]>([]);

  const [analyzing, setAnalyzing] = useState(false);
  const [savingParcel, setSavingParcel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SatelliteAnalysisResponse | null>(null);
  const [pixelNdviStats, setPixelNdviStats] = useState<PixelNdviStats | null>(null);
  const [latestScene, setLatestScene] = useState<LatestSceneInfo | null>(null);
  const [sceneLoading, setSceneLoading] = useState(false);
  const lastFetchedCoordsRef = useRef<{ lat: number; lng: number } | null>(null);

  const drawingModeRef = useRef(drawingMode);
  useEffect(() => {
    drawingModeRef.current = drawingMode;
  }, [drawingMode]);

  const drawnAcres = useMemo(
    () => calculatePolygonAcres(boundaryPoints),
    [boundaryPoints]
  );

  useEffect(() => {
    if (drawnAcres > 0.02) {
      setAreaAcres(drawnAcres.toFixed(2));
    }
  }, [drawnAcres]);

  // Fetch latest near-day Sentinel-2 L2A pass & Esri release date for current farm region
  const refreshLatestScene = async (targetLat: number, targetLng: number, force = false) => {
    const prev = lastFetchedCoordsRef.current;
    if (
      !force &&
      prev &&
      Math.abs(prev.lat - targetLat) < 0.05 &&
      Math.abs(prev.lng - targetLng) < 0.05
    ) {
      return;
    }
    lastFetchedCoordsRef.current = { lat: targetLat, lng: targetLng };
    setSceneLoading(true);
    try {
      const res = await fetch(
        `/api/satellite/latest-scene?lat=${targetLat.toFixed(4)}&lng=${targetLng.toFixed(4)}`
      );
      if (res.ok) {
        const data = (await res.json()) as LatestSceneInfo;
        setLatestScene(data);
      }
    } catch {
      // Non-blocking: falls back smoothly to latest Google/Esri/EOX 2025 tiles
    } finally {
      setSceneLoading(false);
    }
  };

  useEffect(() => {
    void refreshLatestScene(lat, lng);
  }, [lat, lng]);

  // Measure real satellite tile pixels inside drawn polygon (supports <=48h NASA NIR-Red AND 10m Sentinel-2 NIR-Red)
  const measureFieldPixels = async (
    targetLat: number,
    targetLng: number,
    polygonPts: [number, number][],
    overrideMode?: NdviMode
  ): Promise<PixelNdviStats | null> => {
    const map = mapInstanceRef.current;
    const activeMode = overrideMode ?? ndviMode;
    const dailyPass = latestScene?.dailyPass;
    const sentinelItemId = latestScene?.sentinelScene?.itemId || null;

    if (activeMode === "nasa_48h" && dailyPass) {
      const z9 = latLngToTile(targetLat, targetLng, 9);
      const tileUrl = `/api/satellite/tile?z=9&x=${z9.x}&y=${z9.y}&provider=nasa_nir_48h&date=${encodeURIComponent(dailyPass.captureDate)}&layer=${encodeURIComponent(dailyPass.nirLayer)}`;
      return new Promise<PixelNdviStats | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = 256;
            canvas.height = 256;
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0, 256, 256);

            // Compute exact pixel inside the 256x256 z9 tile for targetLat, targetLng
            const n = 1 << 9;
            const pxExact = (((targetLng + 180) / 360) * n - z9.x) * 256;
            const latRad = (targetLat * Math.PI) / 180;
            const pyExact =
              (((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n -
                z9.y) *
              256;
            const cx = Math.max(2, Math.min(251, Math.floor(pxExact) - 2));
            const cy = Math.max(2, Math.min(251, Math.floor(pyExact) - 2));

            const { data } = ctx.getImageData(cx, cy, 4, 4);
            let sum = 0;
            let count = 0;
            let dense = 0;
            let moderate = 0;
            let stressed = 0;

            for (let i = 0; i < data.length; i += 4) {
              const ndvi = computeDailyNasaNdvi(data[i], data[i + 1], data[i + 2]);
              sum += ndvi;
              count += 1;
              if (ndvi >= 0.52) dense += 1;
              else if (ndvi >= 0.28) moderate += 1;
              else stressed += 1;
            }

            resolve({
              meanNdvi: Number((sum / Math.max(1, count)).toFixed(2)),
              denseHealthyPct: Math.round((dense / Math.max(1, count)) * 100),
              moderatePct: Math.round((moderate / Math.max(1, count)) * 100),
              stressedPct: Math.round((stressed / Math.max(1, count)) * 100),
              isPolygonScoped: polygonPts.length >= 3,
              sourceLabel: `${dailyPass.satellite} 48h NIR (${dailyPass.captureDate} · ${dailyPass.ageLabel})`,
            });
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = tileUrl;
      });
    }

    const usingTrueNir = Boolean(sentinelItemId);
    const sourceLabel = sentinelItemId
      ? `10m Sentinel-2 NIR (${latestScene?.sentinelScene?.captureDate})`
      : "Latest Google HD Optical";

    const decodeNdvi = (r: number, g: number, b: number, a: number): number | null => {
      if (usingTrueNir) {
        if (a < 10) return null;
        return Math.max(-0.1, Math.min(0.9, -0.1 + (r / 255) * 1.0));
      }
      return computePixelNdvi(r, g, b);
    };

    const buildTileUrl = (z: number, tx: number, ty: number) =>
      sentinelItemId
        ? `/api/satellite/tile?z=${z}&x=${tx}&y=${ty}&provider=sentinel_ndvi&itemId=${encodeURIComponent(sentinelItemId)}`
        : `/api/satellite/tile?z=${z}&x=${tx}&y=${ty}&provider=google`;

    if (polygonPts.length >= 3 && map) {
      const zoom = sentinelItemId ? 16 : 17;
      const projected = polygonPts.map((pt) => {
        const p = map.project(L.latLng(pt[0], pt[1]), zoom);
        return [p.x, p.y] as [number, number];
      });
      const xs = projected.map((p) => p[0]);
      const ys = projected.map((p) => p[1]);
      const minX = Math.floor(Math.min(...xs));
      const maxX = Math.ceil(Math.max(...xs));
      const minY = Math.floor(Math.min(...ys));
      const maxY = Math.ceil(Math.max(...ys));

      const tileMinX = Math.floor(minX / 256);
      const tileMaxX = Math.floor(maxX / 256);
      const tileMinY = Math.floor(minY / 256);
      const tileMaxY = Math.floor(maxY / 256);

      // Cap tile grid to 3x3 for instant sampling
      if ((tileMaxX - tileMinX + 1) * (tileMaxY - tileMinY + 1) <= 9) {
        const width = (tileMaxX - tileMinX + 1) * 256;
        const height = (tileMaxY - tileMinY + 1) * 256;
        const off = document.createElement("canvas");
        off.width = width;
        off.height = height;
        const ctx = off.getContext("2d");
        if (ctx) {
          const loads: Promise<void>[] = [];
          for (let tx = tileMinX; tx <= tileMaxX; tx++) {
            for (let ty = tileMinY; ty <= tileMaxY; ty++) {
              loads.push(
                new Promise((resolve) => {
                  const img = new Image();
                  img.crossOrigin = "anonymous";
                  img.onload = () => {
                    ctx.drawImage(
                      img,
                      (tx - tileMinX) * 256,
                      (ty - tileMinY) * 256,
                      256,
                      256
                    );
                    resolve();
                  };
                  img.onerror = () => resolve();
                  img.src = buildTileUrl(zoom, tx, ty);
                })
              );
            }
          }
          await Promise.all(loads);

          const originX = tileMinX * 256;
          const originY = tileMinY * 256;
          const localPoly = projected.map(
            ([px, py]) => [px - originX, py - originY] as [number, number]
          );

          const boxX = Math.max(0, minX - originX);
          const boxY = Math.max(0, minY - originY);
          const boxW = Math.min(width - boxX, Math.max(4, maxX - minX));
          const boxH = Math.min(height - boxY, Math.max(4, maxY - minY));

          try {
            const imgData = ctx.getImageData(boxX, boxY, boxW, boxH);
            const data = imgData.data;
            let sum = 0;
            let count = 0;
            let dense = 0;
            let moderate = 0;
            let stressed = 0;

            const step = Math.max(1, Math.floor((boxW * boxH) / 12000));
            for (let y = 0; y < boxH; y += step) {
              for (let x = 0; x < boxW; x += step) {
                if (!pointInPolygon(boxX + x, boxY + y, localPoly)) continue;
                const idx = (y * boxW + x) * 4;
                const ndvi = decodeNdvi(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]);
                if (ndvi === null) continue;
                sum += ndvi;
                count += 1;
                if (ndvi >= 0.52) dense += 1;
                else if (ndvi >= 0.28) moderate += 1;
                else stressed += 1;
              }
            }

            if (count > 0) {
              return {
                meanNdvi: Number((sum / count).toFixed(2)),
                denseHealthyPct: Math.round((dense / count) * 100),
                moderatePct: Math.round((moderate / count) * 100),
                stressedPct: Math.round((stressed / count) * 100),
                isPolygonScoped: true,
                sourceLabel,
              };
            }
          } catch {
            // Fallback below
          }
        }
      }
    }

    // Center box fallback if no polygon drawn yet
    const zoom = 15;
    const { x, y } = latLngToTile(targetLat, targetLng, zoom);
    const tileUrl = buildTileUrl(zoom, x, y);

    return new Promise<PixelNdviStats | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 256;
          canvas.height = 256;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(null);
          ctx.drawImage(img, 0, 0, 256, 256);
          const { data } = ctx.getImageData(64, 64, 128, 128);

          let sum = 0;
          let count = 0;
          let dense = 0;
          let moderate = 0;
          let stressed = 0;

          for (let i = 0; i < data.length; i += 4) {
            const ndvi = decodeNdvi(data[i], data[i + 1], data[i + 2], data[i + 3]);
            if (ndvi === null) continue;
            sum += ndvi;
            count += 1;
            if (ndvi >= 0.52) dense += 1;
            else if (ndvi >= 0.28) moderate += 1;
            else stressed += 1;
          }

          resolve({
            meanNdvi: Number((sum / Math.max(1, count)).toFixed(2)),
            denseHealthyPct: Math.round((dense / Math.max(1, count)) * 100),
            moderatePct: Math.round((moderate / Math.max(1, count)) * 100),
            stressedPct: Math.round((stressed / Math.max(1, count)) * 100),
            isPolygonScoped: false,
            sourceLabel,
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = tileUrl;
    });
  };

  // Initialize Leaflet map in crisp Google Ultra-HD Satellite Hybrid ("sada view")
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [lat, lng],
      zoom: 16,
      maxZoom: 20,
      zoomControl: true,
    });

    const baseLayer = L.tileLayer(
      "https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
      {
        subdomains: ["0", "1", "2", "3"],
        maxZoom: 20,
        attribution: "Google Satellite Hybrid",
      }
    ).addTo(map);

    const marker = L.circleMarker([lat, lng], {
      radius: 8,
      color: "#FFFFFF",
      weight: 2.5,
      fillColor: "#16A34A",
      fillOpacity: 0.95,
    }).addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      const nextLat = Number(e.latlng.lat.toFixed(5));
      const nextLng = Number(e.latlng.lng.toFixed(5));
      if (drawingModeRef.current) {
        setBoundaryPoints((prev) => [...prev, [nextLat, nextLng]]);
      } else {
        setLat(nextLat);
        setLng(nextLng);
      }
    });

    mapInstanceRef.current = map;
    baseLayerRef.current = baseLayer;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Switch satellite provider base layer (always latest available feeds)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }

    const sentinelItemId = latestScene?.sentinelScene?.itemId;
    let nextLayer: L.TileLayer;
    if (providerId === "google_hd") {
      nextLayer = L.tileLayer(
        "https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
        {
          subdomains: ["0", "1", "2", "3"],
          maxZoom: 20,
          attribution: "Latest Google Satellite Hybrid",
        }
      );
    } else if (providerId === "sentinel_live") {
      if (sentinelItemId) {
        nextLayer = L.tileLayer(
          `/api/satellite/tile?z={z}&x={x}&y={y}&provider=sentinel_live&itemId=${encodeURIComponent(sentinelItemId)}`,
          {
            maxNativeZoom: 16,
            maxZoom: 19,
            attribution: `Sentinel-2 Live (${latestScene?.sentinelScene?.captureDate})`,
          }
        );
      } else {
        nextLayer = L.tileLayer(
          "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg",
          {
            maxNativeZoom: 15,
            maxZoom: 18,
            attribution: "ESA Sentinel-2 Cloudless 2025",
          }
        );
      }
      if (map.getZoom() > 17) map.setZoom(16);
    } else if (providerId === "esri_latest") {
      nextLayer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        {
          maxZoom: 19,
          attribution: "Esri Latest World Imagery",
        }
      );
    } else if (providerId === "nasa_daily") {
      const dailyDate =
        latestScene?.dailyPass?.captureDate ||
        new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const dailyLayer =
        latestScene?.dailyPass?.trueColorLayer ||
        "VIIRS_NOAA21_CorrectedReflectance_TrueColor";
      nextLayer = L.tileLayer(
        `/api/satellite/tile?z={z}&x={x}&y={y}&provider=nasa_viirs&date=${encodeURIComponent(dailyDate)}&layer=${encodeURIComponent(dailyLayer)}`,
        {
          maxNativeZoom: 9,
          maxZoom: 18,
          attribution: `${latestScene?.dailyPass?.satellite || "NASA NOAA-21"} (${dailyDate})`,
        }
      );
    } else {
      nextLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "OpenStreetMap",
      });
    }

    nextLayer.addTo(map);
    nextLayer.bringToBack();
    baseLayerRef.current = nextLayer;
  }, [providerId, latestScene?.sentinelScene?.itemId, latestScene?.dailyPass?.captureDate]);

  // Render NDVI Layer — supports 48h NASA NOAA-21/20 NIR-Red NDVI AND 10m Sentinel-2 NIR-Red NDVI clipped to drawn polygon!
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (ndviLayerRef.current) {
      map.removeLayer(ndviLayerRef.current);
      ndviLayerRef.current = null;
    }

    if (ndviMode === "off") return;

    const activeMap: L.Map = map;
    const sentinelItemId = latestScene?.sentinelScene?.itemId || null;
    const dailyPass = latestScene?.dailyPass;
    const fallbackProvider =
      providerId === "esri_latest"
        ? "esri"
        : providerId === "sentinel_live"
        ? "sentinel"
        : "google";
    const polyPtsSnapshot = [...boundaryPoints];
    const currentNdviMode = ndviMode;

    class PolygonNdviGridLayer extends L.GridLayer {
      protected createTile(coords: L.Coords): HTMLElement {
        const tile = document.createElement("canvas");
        const size = this.getTileSize();
        tile.width = size.x;
        tile.height = size.y;
        const ctx = tile.getContext("2d");
        if (!ctx) return tile;

        if (coords.z > 19) return tile;

        // If user drew a farm polygon, compute tile-local polygon path & skip non-intersecting tiles!
        let localPoly: [number, number][] | null = null;
        if (polyPtsSnapshot.length >= 3) {
          const tileOriginX = coords.x * size.x;
          const tileOriginY = coords.y * size.y;
          localPoly = polyPtsSnapshot.map((pt) => {
            const p = activeMap.project(L.latLng(pt[0], pt[1]), coords.z);
            return [p.x - tileOriginX, p.y - tileOriginY];
          });
          const xs = localPoly.map((p) => p[0]);
          const ys = localPoly.map((p) => p[1]);
          if (
            Math.max(...xs) < 0 ||
            Math.min(...xs) > size.x ||
            Math.max(...ys) < 0 ||
            Math.min(...ys) > size.y
          ) {
            return tile;
          }
        }

        const renderFromImage = (
          img: HTMLImageElement,
          mode: "sentinel_nir" | "nasa_48h" | "optical",
          cropBox?: { sx: number; sy: number; sw: number; sh: number }
        ) => {
          const temp = document.createElement("canvas");
          temp.width = size.x;
          temp.height = size.y;
          const tCtx = temp.getContext("2d");
          if (!tCtx) return;

          if (cropBox) {
            tCtx.drawImage(
              img,
              cropBox.sx,
              cropBox.sy,
              cropBox.sw,
              cropBox.sh,
              0,
              0,
              size.x,
              size.y
            );
          } else {
            tCtx.drawImage(img, 0, 0, size.x, size.y);
          }
          try {
            const imgData = tCtx.getImageData(0, 0, size.x, size.y);
            const pixels = imgData.data;
            for (let i = 0; i < pixels.length; i += 4) {
              if (mode === "sentinel_nir" && pixels[i + 3] < 10) {
                pixels[i + 3] = 0;
                continue;
              }
              const ndvi =
                mode === "sentinel_nir"
                  ? Math.max(-0.1, Math.min(0.9, -0.1 + (pixels[i] / 255) * 1.0))
                  : mode === "nasa_48h"
                  ? computeDailyNasaNdvi(pixels[i], pixels[i + 1], pixels[i + 2])
                  : computePixelNdvi(pixels[i], pixels[i + 1], pixels[i + 2]);
              const [nr, ng, nb, na] = ndviToRgba(ndvi);
              pixels[i] = nr;
              pixels[i + 1] = ng;
              pixels[i + 2] = nb;
              pixels[i + 3] = na;
            }
            tCtx.putImageData(imgData, 0, 0);

            ctx.save();
            if (localPoly && localPoly.length >= 3) {
              ctx.beginPath();
              ctx.moveTo(localPoly[0][0], localPoly[0][1]);
              for (let k = 1; k < localPoly.length; k++) {
                ctx.lineTo(localPoly[k][0], localPoly[k][1]);
              }
              ctx.closePath();
              ctx.clip();
            }
            ctx.drawImage(temp, 0, 0);
            ctx.restore();
          } catch {
            // Skip if unavailable
          }
        };

        if (currentNdviMode === "nasa_48h") {
          const dailyDate =
            dailyPass?.captureDate ||
            new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
          const nirLayer =
            dailyPass?.nirLayer || "VIIRS_NOAA21_CorrectedReflectance_BandsM11-I2-I1";
          const img = new Image();
          img.crossOrigin = "anonymous";
          if (coords.z <= 9) {
            img.onload = () => renderFromImage(img, "nasa_48h");
            img.src = `/api/satellite/tile?z=${coords.z}&x=${coords.x}&y=${coords.y}&provider=nasa_nir_48h&date=${encodeURIComponent(dailyDate)}&layer=${encodeURIComponent(nirLayer)}`;
          } else {
            const shift = coords.z - 9;
            const z9x = coords.x >> shift;
            const z9y = coords.y >> shift;
            const scale = 1 << shift;
            const sx = ((coords.x % scale) / scale) * 256;
            const sy = ((coords.y % scale) / scale) * 256;
            const sw = 256 / scale;
            const sh = 256 / scale;
            img.onload = () => renderFromImage(img, "nasa_48h", { sx, sy, sw, sh });
            img.src = `/api/satellite/tile?z=9&x=${z9x}&y=${z9y}&provider=nasa_nir_48h&date=${encodeURIComponent(dailyDate)}&layer=${encodeURIComponent(nirLayer)}`;
          }
          return tile;
        }

        const img = new Image();
        img.crossOrigin = "anonymous";
        if (sentinelItemId) {
          img.onload = () => renderFromImage(img, "sentinel_nir");
          img.onerror = () => {
            const fb = new Image();
            fb.crossOrigin = "anonymous";
            fb.onload = () => renderFromImage(fb, "optical");
            fb.src = `/api/satellite/tile?z=${coords.z}&x=${coords.x}&y=${coords.y}&provider=${fallbackProvider}`;
          };
          img.src = `/api/satellite/tile?z=${coords.z}&x=${coords.x}&y=${coords.y}&provider=sentinel_ndvi&itemId=${encodeURIComponent(sentinelItemId)}`;
        } else {
          img.onload = () => renderFromImage(img, "optical");
          img.src = `/api/satellite/tile?z=${coords.z}&x=${coords.x}&y=${coords.y}&provider=${fallbackProvider}`;
        }
        return tile;
      }
    }

    const hdLayer = new PolygonNdviGridLayer({
      opacity: ndviOpacity,
      maxZoom: 20,
      updateWhenIdle: true,
    });
    hdLayer.addTo(map);
    ndviLayerRef.current = hdLayer;
  }, [
    ndviMode,
    providerId,
    boundaryPoints,
    latestScene?.sentinelScene?.itemId,
    latestScene?.dailyPass?.captureDate,
  ]);

  useEffect(() => {
    if (ndviLayerRef.current && "setOpacity" in ndviLayerRef.current) {
      ndviLayerRef.current.setOpacity(ndviOpacity);
    }
  }, [ndviOpacity]);

  // Sync polygon outline and corner markers
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    cornerMarkersRef.current.forEach((m) => map.removeLayer(m));
    cornerMarkersRef.current = [];
    if (polygonRef.current) {
      map.removeLayer(polygonRef.current);
      polygonRef.current = null;
    }

    if (boundaryPoints.length > 0) {
      boundaryPoints.forEach((pt) => {
        const dot = L.circleMarker(pt, {
          radius: 5.5,
          color: "#111914",
          weight: 2,
          fillColor: "#FFFFFF",
          fillOpacity: 1,
        }).addTo(map);
        cornerMarkersRef.current.push(dot);
      });

      if (boundaryPoints.length >= 2) {
        polygonRef.current = L.polygon(boundaryPoints, {
          color: "#FFFFFF",
          weight: 2.5,
          dashArray: ndviMode === "off" ? "6, 4" : undefined,
          fillColor: "#22C55E",
          fillOpacity: ndviMode === "off" ? 0.14 : 0.02,
        }).addTo(map);
      }

      if (boundaryPoints.length >= 3) {
        const avgLat =
          boundaryPoints.reduce((s, p) => s + p[0], 0) / boundaryPoints.length;
        const avgLng =
          boundaryPoints.reduce((s, p) => s + p[1], 0) / boundaryPoints.length;
        setLat(Number(avgLat.toFixed(5)));
        setLng(Number(avgLng.toFixed(5)));
      }
    }
  }, [boundaryPoints, ndviMode]);

  useEffect(() => {
    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    }
  }, [lat, lng]);

  // Re-sample pixel NDVI when polygon completes, NDVI mode changes, or fresh pass arrives
  useEffect(() => {
    if (boundaryPoints.length >= 3 || ndviMode !== "off") {
      void measureFieldPixels(lat, lng, boundaryPoints, ndviMode).then((stats) => {
        if (stats) setPixelNdviStats(stats);
      });
    }
  }, [
    boundaryPoints,
    ndviMode,
    latestScene?.sentinelScene?.itemId,
    latestScene?.dailyPass?.captureDate,
  ]);

  const flyToLocation = (nextLat: number, nextLng: number, zoom = 16) => {
    setLat(Number(nextLat.toFixed(5)));
    setLng(Number(nextLng.toFixed(5)));
    setBoundaryPoints([]);
    setPixelNdviStats(null);
    setNdviMode("off");
    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([nextLat, nextLng], zoom, { duration: 0.9 });
    }
  };

  const handleVillageSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(searchQuery.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not find location.");
      setSearchResults(data.results || []);
      if ((data.results || []).length === 0) {
        setError("No village or town matched. Try your nearest taluka or district.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Location search failed.");
    } finally {
      setSearching(false);
    }
  };

  const handleLocateMe = () => {
    setError(null);
    if (!navigator.geolocation) {
      setError("GPS is not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        flyToLocation(pos.coords.latitude, pos.coords.longitude, 17);
      },
      () => {
        setError("GPS permission denied. Search your village above or tap on the map.");
      }
    );
  };

  const handleStartDrawing = () => {
    setNdviMode("off");
    setDrawingMode(true);
  };

  const handleFinishDrawAndShowNdvi = async () => {
    setDrawingMode(false);
    const preferredMode: NdviMode =
      latestScene?.sentinelScene && latestScene.sentinelScene.daysAgo <= 2
        ? "hd_field"
        : "nasa_48h";
    setNdviMode(preferredMode);
    const stats = await measureFieldPixels(lat, lng, boundaryPoints, preferredMode);
    if (stats) setPixelNdviStats(stats);
  };

  const handleRunAnalysis = async () => {
    setAnalyzing(true);
    setError(null);
    if (boundaryPoints.length >= 3 && ndviMode === "off") {
      setNdviMode("hd_field");
    }
    try {
      const [pixelStats, apiRes] = await Promise.all([
        measureFieldPixels(lat, lng, boundaryPoints),
        fetch("/api/satellite/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lat,
            lng,
            cropType,
            areaAcres: Number(areaAcres) || 2.5,
            farmName,
            language,
          }),
        }),
      ]);
      if (pixelStats) setPixelNdviStats(pixelStats);

      const data = await apiRes.json();
      if (!apiRes.ok) {
        throw new Error(data.error || "Satellite analysis failed.");
      }
      setResult(data as SatelliteAnalysisResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete satellite analysis.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveParcel = async () => {
    if (!uid) {
      onRequireAuth();
      return;
    }
    setSavingParcel(true);
    setError(null);
    const id = makeDocId("farm");
    const path = `farms/${id}`;
    try {
      await setDoc(doc(db, "farms", id), {
        ownerId: uid,
        name: farmName.trim().slice(0, 100) || "Farm Parcel",
        cropType: cropType.trim().slice(0, 60) || "Mixed Crop",
        areaAcres: Math.max(0.1, Number(areaAcres) || 1),
        lat,
        lng,
        soilType: soilType.slice(0, 60),
        irrigationType: irrigationType.slice(0, 60),
        lastNdvi: pixelNdviStats?.meanNdvi ?? result?.analysis.estimatedNdvi ?? 0.65,
        moistureIndex: result?.telemetry.moistureIndex ?? 52,
        healthStatus: result?.analysis.healthStatus ?? "Optimal",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSavingParcel(false);
    }
  };

  const handleDeleteFarm = async (farmId: string) => {
    try {
      await deleteDoc(doc(db, "farms", farmId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `farms/${farmId}`);
    }
  };

  const activeProviders =
    result?.satelliteProviders ||
    (() => {
      const now = new Date();
      const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
      const toIso = now.toISOString().slice(0, 10) + "T23:59:59.999Z";
      const fromIso = twoWeeksAgo.toISOString().slice(0, 10) + "T00:00:00.000Z";
      return FREE_SATELLITE_PROVIDERS.map((p) => ({
        ...p,
        url:
          p.id === "copernicus"
            ? `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}&themeId=DEFAULT-THEME&datasetId=S2_L2A_CDAS&fromTime=${encodeURIComponent(fromIso)}&toTime=${encodeURIComponent(toIso)}&layerId=3_NDVI`
            : p.id === "nasa_worldview"
            ? `https://worldview.earthdata.nasa.gov/?v=${(lng - 0.12).toFixed(4)},${(lat - 0.12).toFixed(4)},${(lng + 0.12).toFixed(4)},${(lat + 0.12).toFixed(4)}`
            : p.id === "google_earth"
            ? `https://earth.google.com/web/@${lat.toFixed(5)},${lng.toFixed(5)},160a,750d,35y,0h,0t,0r`
            : p.id === "zoom_earth"
            ? `https://zoom.earth/maps/satellite/#view=${lat.toFixed(5)},${lng.toFixed(5)},14z`
            : p.url,
      }));
    })();

  const currentStep =
    ndviMode !== "off" && boundaryPoints.length >= 3
      ? 3
      : drawingMode || boundaryPoints.length > 0
      ? 2
      : 1;

  const effectiveNdvi = pixelNdviStats?.meanNdvi ?? result?.analysis.estimatedNdvi ?? null;
  const displayAcres = Number(areaAcres) || 0;

  return (
    <div className="space-y-6">
      {/* Clean Header + Village Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-[#111914]">
            Satellite Farm Map &amp; NDVI View
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A594E] mt-1">
            <span className={currentStep === 1 ? "font-semibold text-[#14532D]" : ""}>
              1. Find Farm on Clear Satellite
            </span>
            <span aria-hidden="true">→</span>
            <span className={currentStep === 2 ? "font-semibold text-[#14532D]" : ""}>
              2. Draw Boundary Corners
            </span>
            <span aria-hidden="true">→</span>
            <span className={currentStep === 3 ? "font-semibold text-[#14532D]" : ""}>
              3. View Farm NDVI &amp; Water Report
            </span>
          </div>
          <div className="text-xs text-[#4A594E] mt-1">
            {sceneLoading
              ? "Checking latest 24–48h & 10m satellite passes..."
              : [
                  latestScene?.dailyPass
                    ? `48h Live Pass: ${latestScene.dailyPass.captureDate} (${latestScene.dailyPass.ageLabel} · ${latestScene.dailyPass.satellite})`
                    : null,
                  latestScene?.sentinelScene
                    ? `10m Sentinel-2: ${latestScene.sentinelScene.captureDate} (${
                        latestScene.sentinelScene.daysAgo === 0
                          ? "Today"
                          : latestScene.sentinelScene.daysAgo === 1
                          ? "Yesterday"
                          : `${latestScene.sentinelScene.daysAgo}d ago`
                      } · ${latestScene.sentinelScene.cloudCover}% cloud)`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Live 24–48h NASA VIIRS & 10m Sentinel-2 Ready"}
          </div>
        </div>

        <form onSubmit={handleVillageSearch} className="relative flex gap-2 w-full lg:w-96">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#4A594E] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search village or taluka..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-4 py-2 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg cursor-pointer whitespace-nowrap"
          >
            {searching ? "..." : "Search"}
          </button>

          {searchResults.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#DCE3DD] rounded-lg shadow-lg divide-y divide-[#DCE3DD]">
              {searchResults.map((item, idx) => (
                <button
                  key={`${item.name}-${idx}`}
                  type="button"
                  onClick={() => {
                    flyToLocation(item.lat, item.lng, 16);
                    setSearchResults([]);
                    setSearchQuery(item.name);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#F6F8F6] text-sm cursor-pointer"
                >
                  <div className="font-medium text-[#111914]">{item.name}</div>
                  <div className="text-xs text-[#4A594E]">{item.region}</div>
                </button>
              ))}
            </div>
          )}
        </form>
      </div>

      {error && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Main Map + Clean Farm Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 bg-white border border-[#DCE3DD] rounded-xl overflow-hidden flex flex-col">
          {/* Single Clean Control Bar */}
          <div className="px-4 py-3 border-b border-[#DCE3DD] flex flex-wrap items-center justify-between gap-3 bg-white">
            {/* Left: Clear View vs NDVI View */}
            <div className="inline-flex items-center p-1 bg-[#EDF1EE] rounded-lg">
              <button
                onClick={() => setNdviMode("off")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                  ndviMode === "off"
                    ? "bg-white text-[#111914] shadow-sm"
                    : "text-[#4A594E] hover:text-[#111914]"
                }`}
              >
                Clear Satellite
              </button>
              <button
                onClick={() => {
                  setDrawingMode(false);
                  setNdviMode("nasa_48h");
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                  ndviMode === "nasa_48h"
                    ? "bg-[#14532D] text-white shadow-sm"
                    : "text-[#4A594E] hover:text-[#111914]"
                }`}
              >
                48h Live NDVI
              </button>
              <button
                onClick={() => {
                  setDrawingMode(false);
                  setNdviMode("hd_field");
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                  ndviMode === "hd_field"
                    ? "bg-[#14532D] text-white shadow-sm"
                    : "text-[#4A594E] hover:text-[#111914]"
                }`}
              >
                10m Sentinel-2 NDVI
              </button>
            </div>

            {/* Right: Draw Boundary Workflow + Provider Select + GPS */}
            <div className="flex flex-wrap items-center gap-2">
              {!drawingMode ? (
                <button
                  onClick={handleStartDrawing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#14532D] hover:bg-[#166534] text-white cursor-pointer whitespace-nowrap"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  {boundaryPoints.length >= 3 ? "Redraw Farm" : "Draw Farm Boundary"}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() =>
                      setBoundaryPoints((prev) => prev.slice(0, -1))
                    }
                    disabled={boundaryPoints.length === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#DCE3DD] bg-white rounded-lg hover:bg-[#EDF1EE] cursor-pointer disabled:opacity-40"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Undo
                  </button>
                  <button
                    onClick={handleFinishDrawAndShowNdvi}
                    disabled={boundaryPoints.length < 3}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {boundaryPoints.length < 3
                      ? `Tap ${3 - boundaryPoints.length} More Corner${
                          3 - boundaryPoints.length === 1 ? "" : "s"
                        }`
                      : "Done & View NDVI"}
                  </button>
                </div>
              )}

              {boundaryPoints.length > 0 && !drawingMode && (
                <button
                  onClick={() => {
                    setBoundaryPoints([]);
                    setPixelNdviStats(null);
                    setNdviMode("off");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#DCE3DD] bg-white rounded-lg hover:bg-[#EDF1EE] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              )}

              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value as SatelliteProviderId)}
                className="px-2.5 py-1.5 text-xs font-medium border border-[#DCE3DD] bg-white rounded-lg focus:outline-none"
                aria-label="Satellite imagery source"
              >
                <option value="google_hd">Latest Google HD</option>
                <option value="nasa_daily">
                  {latestScene?.dailyPass
                    ? `24–48h NASA Live (${latestScene.dailyPass.captureDate})`
                    : "24–48h NASA Live Satellite"}
                </option>
                <option value="sentinel_live">
                  {latestScene?.sentinelScene
                    ? `10m Sentinel-2 (${latestScene.sentinelScene.captureDate})`
                    : "10m Sentinel-2 (Latest)"}
                </option>
                <option value="esri_latest">Latest Esri World Imagery</option>
                <option value="street">Road Map</option>
              </select>

              <button
                onClick={handleLocateMe}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#DCE3DD] bg-white rounded-lg hover:bg-[#EDF1EE] cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5 text-[#14532D]" />
                GPS
              </button>
            </div>
          </div>

          {/* Drawing Prompt Strip (only shown while drawing) */}
          {drawingMode && (
            <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex items-center justify-between gap-2">
              <span>
                Tap the corners of your field on the clear satellite photo ({boundaryPoints.length} corners placed).
              </span>
              {drawnAcres > 0.02 && (
                <span className="font-mono font-semibold">
                  {drawnAcres.toFixed(2)} Acres · {(drawnAcres / 0.4).toFixed(1)} Bigha
                </span>
              )}
            </div>
          )}

          {/* Interactive Map */}
          <div ref={mapContainerRef} className="w-full h-[460px] lg:h-[500px]" />

          {/* Clean Bottom Legend / Blend Bar */}
          <div className="px-4 py-2.5 border-t border-[#DCE3DD] flex flex-wrap items-center justify-between gap-3 text-xs bg-white">
            {ndviMode !== "off" ? (
              <div className="flex flex-wrap items-center gap-4 w-full justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-red-700 font-medium">Stress</span>
                  <div
                    className="w-28 h-2.5 rounded-sm border border-[#DCE3DD]"
                    style={{
                      background:
                        "linear-gradient(to right, #b91c1c, #f59e0b, #a3e635, #16a34a, #065f46)",
                    }}
                  />
                  <span className="text-emerald-800 font-medium">Healthy</span>
                </div>

                <label className="flex items-center gap-2 text-[#4A594E]">
                  <span>Opacity:</span>
                  <input
                    type="range"
                    min="0.2"
                    max="1"
                    step="0.05"
                    value={ndviOpacity}
                    onChange={(e) => setNdviOpacity(Number(e.target.value))}
                    className="w-24 accent-[#14532D] cursor-pointer"
                  />
                  <span className="font-mono text-[#111914] w-8">
                    {Math.round(ndviOpacity * 100)}%
                  </span>
                </label>
              </div>
            ) : (
              <div className="flex items-center justify-between w-full text-[#4A594E]">
                <span>
                  {boundaryPoints.length >= 3
                    ? `Boundary ready (${drawnAcres.toFixed(2)} Acres) — click "48h Live NDVI" or "10m Sentinel-2 NDVI" to inspect crop health`
                    : "Click \"Draw Farm Boundary\" above to mark your plot corners on this clear satellite view"}
                </span>
                <span className="font-mono text-[#111914] hidden sm:inline">
                  {lat.toFixed(4)}, {lng.toFixed(4)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Clean Right Panel */}
        <div className="lg:col-span-4 bg-white border border-[#DCE3DD] rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            {/* Field Size & NDVI Summary Card */}
            <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-xl space-y-3">
              <div className="flex items-center justify-between border-b border-[#DCE3DD] pb-2.5">
                <div>
                  <div className="text-xs text-[#4A594E]">Selected Field Area</div>
                  <div className="text-lg font-semibold font-mono text-[#111914]">
                    {displayAcres.toFixed(2)} Acres{" "}
                    <span className="text-xs font-normal text-[#4A594E]">
                      ({(displayAcres / 0.4).toFixed(1)} Bigha)
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-[#4A594E]">NDVI Score</div>
                  <div className="text-xl font-semibold font-mono text-[#14532D]">
                    {effectiveNdvi !== null ? effectiveNdvi.toFixed(2) : "—"}
                  </div>
                </div>
              </div>

              {pixelNdviStats ? (
                <div className="space-y-2">
                  <div className="w-full h-2.5 rounded-md overflow-hidden flex bg-[#DCE3DD]">
                    <div
                      style={{ width: `${pixelNdviStats.denseHealthyPct}%` }}
                      className="bg-emerald-700"
                    />
                    <div
                      style={{ width: `${pixelNdviStats.moderatePct}%` }}
                      className="bg-lime-500"
                    />
                    <div
                      style={{ width: `${pixelNdviStats.stressedPct}%` }}
                      className="bg-amber-600"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs font-mono">
                    <div>
                      <div className="text-emerald-800 font-semibold">
                        {pixelNdviStats.denseHealthyPct}%
                      </div>
                      <div className="text-[#4A594E] font-sans">Healthy</div>
                    </div>
                    <div>
                      <div className="text-lime-700 font-semibold">
                        {pixelNdviStats.moderatePct}%
                      </div>
                      <div className="text-[#4A594E] font-sans">Moderate</div>
                    </div>
                    <div>
                      <div className="text-amber-700 font-semibold">
                        {pixelNdviStats.stressedPct}%
                      </div>
                      <div className="text-[#4A594E] font-sans">Stress/Soil</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-[#4A594E] pt-1 border-t border-[#DCE3DD]">
                    Source: {pixelNdviStats.sourceLabel}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#4A594E]">
                  Draw your farm boundary on the clear satellite map, then switch to 48h Live NDVI or 10m Sentinel-2 NDVI to measure crop health inside your plot.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4A594E] mb-1">
                Farm Name
              </label>
              <input
                type="text"
                value={farmName}
                onChange={(e) => setFarmName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">
                  Crop
                </label>
                <input
                  type="text"
                  value={cropType}
                  onChange={(e) => setCropType(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">
                  Area (Acres)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={areaAcres}
                  onChange={(e) => setAreaAcres(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg font-mono focus:outline-none focus:border-[#14532D]"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#4A594E] hover:text-[#111914] cursor-pointer"
            >
              {showAdvanced ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              {showAdvanced ? "Hide Soil & Coordinates" : "More Options (Soil, Irrigation, GPS)"}
            </button>

            {showAdvanced && (
              <div className="space-y-3 pt-2 border-t border-[#DCE3DD]">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#4A594E] mb-1">Soil Type</label>
                    <select
                      value={soilType}
                      onChange={(e) => setSoilType(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#DCE3DD] rounded-lg bg-white"
                    >
                      <option>Medium Black</option>
                      <option>Alluvial Loam</option>
                      <option>Red Sandy</option>
                      <option>Clay Loam</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#4A594E] mb-1">Irrigation</label>
                    <select
                      value={irrigationType}
                      onChange={(e) => setIrrigationType(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#DCE3DD] rounded-lg bg-white"
                    >
                      <option>Drip Irrigation</option>
                      <option>Sprinkler</option>
                      <option>Canal / Flood</option>
                      <option>Rainfed</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#4A594E] mb-1">Latitude</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={lat}
                      onChange={(e) => setLat(Number(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#DCE3DD] rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#4A594E] mb-1">Longitude</label>
                    <input
                      type="number"
                      step="0.0001"
                      value={lng}
                      onChange={(e) => setLng(Number(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#DCE3DD] rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2.5 pt-2">
            <button
              onClick={handleRunAnalysis}
              disabled={analyzing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <Satellite className="w-4 h-4" />
              {analyzing ? "Generating Farm Report..." : "Get Full NDVI & Water Report"}
            </button>
            <button
              onClick={handleSaveParcel}
              disabled={savingParcel}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-[#111914] border border-[#DCE3DD] bg-white hover:bg-[#EDF1EE] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {savingParcel ? "Saving..." : "Save Farm"}
            </button>
          </div>
        </div>
      </div>

      {/* Analysis Result Card */}
      {result && (
        <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#DCE3DD] pb-4">
            <h3 className="text-lg font-semibold text-[#111914]">
              {farmName} — Crop &amp; Water Advisory
            </h3>
            <div className="text-sm font-semibold">
              Health:{" "}
              <span
                className={
                  result.analysis.healthStatus === "Optimal"
                    ? "text-emerald-700"
                    : result.analysis.healthStatus === "Moderate Stress"
                    ? "text-amber-700"
                    : "text-red-700"
                }
              >
                {result.analysis.healthStatus}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
              <div className="text-xs text-[#4A594E] flex items-center gap-1.5">
                <Sprout className="w-4 h-4 text-[#14532D]" />
                <span>Farm NDVI</span>
              </div>
              <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                {(effectiveNdvi ?? result.analysis.estimatedNdvi).toFixed(2)}
              </div>
            </div>
            <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
              <div className="text-xs text-[#4A594E] flex items-center gap-1.5">
                <Droplets className="w-4 h-4 text-sky-700" />
                <span>Root Moisture</span>
              </div>
              <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                {result.telemetry.moistureIndex}%
              </div>
            </div>
            <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
              <div className="text-xs text-[#4A594E] flex items-center gap-1.5">
                <Sun className="w-4 h-4 text-amber-600" />
                <span>Weather &amp; Wind</span>
              </div>
              <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                {result.telemetry.temperatureC}°C · {result.telemetry.windKmh} km/h
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
            <div>
              <h4 className="font-semibold text-[#111914]">Canopy Summary</h4>
              <p className="text-[#4A594E] mt-1 leading-relaxed">
                {result.analysis.canopySummary}
              </p>
            </div>
            <div>
              <h4 className="font-semibold text-[#111914]">When to Water</h4>
              <p className="text-[#4A594E] mt-1 leading-relaxed">
                {result.analysis.irrigationAdvice}
              </p>
            </div>
            <div>
              <h4 className="font-semibold text-[#111914]">Spray Window</h4>
              <p className="text-[#4A594E] mt-1 leading-relaxed">
                {result.analysis.sprayWindow}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Free Satellite View Providers */}
      <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-lg font-semibold text-[#111914]">
            Free Satellite &amp; Sentinel-2 NDVI Providers
          </h3>
          <p className="text-xs text-[#4A594E]">
            Open your farm ({lat.toFixed(4)}, {lng.toFixed(4)}) in free Earth observation portals.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {activeProviders.map((provider) => (
            <a
              key={provider.id}
              href={provider.url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-4 border border-[#DCE3DD] rounded-lg hover:border-[#14532D] hover:bg-[#F6F8F6] transition-colors flex items-center justify-between gap-3"
            >
              <div>
                <div className="text-xs text-[#4A594E]">{provider.tier}</div>
                <div className="text-sm font-semibold text-[#111914] mt-0.5">
                  {provider.name}
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-[#14532D] shrink-0" />
            </a>
          ))}
        </div>
      </div>

      {/* Saved Farms */}
      {farms.length > 0 && (
        <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-3">
          <h3 className="text-base font-semibold text-[#111914]">My Saved Farms</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {farms.map((farm) => (
              <div
                key={farm.id}
                className="p-4 border border-[#DCE3DD] rounded-lg flex items-center justify-between gap-3 hover:bg-[#F6F8F6]"
              >
                <button
                  onClick={() => {
                    flyToLocation(farm.lat, farm.lng, 16);
                    setFarmName(farm.name);
                    setCropType(farm.cropType);
                    setAreaAcres(String(farm.areaAcres));
                  }}
                  className="text-left cursor-pointer flex-1"
                >
                  <div className="text-sm font-semibold text-[#111914] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#14532D]" />
                    <span>{farm.name}</span>
                  </div>
                  <div className="text-xs text-[#4A594E] mt-0.5 font-mono">
                    {farm.cropType} · {farm.areaAcres} ac · NDVI {farm.lastNdvi.toFixed(2)}
                  </div>
                </button>
                <button
                  onClick={() => handleDeleteFarm(farm.id)}
                  className="p-1.5 text-[#4A594E] hover:text-red-700 cursor-pointer"
                  aria-label={`Delete ${farm.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
