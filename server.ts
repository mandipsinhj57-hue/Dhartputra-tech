import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT =
  process.env.NODE_ENV !== "production" ||
  (Boolean(process.env.DEFAULT_APP_PORT) && process.env.PORT === process.env.NGINX_PORT)
    ? Number(process.env.DEFAULT_APP_PORT || 3000)
    : Number(process.env.PORT || 3000);
const MODEL_TEXT = "gemini-4-hydrogen";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured. Add it in Settings > Secrets.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

interface OtpRecord {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

const otpStore = new Map<string, OtpRecord>();

function hashOtp(phone: string, code: string): string {
  return crypto.createHash("sha256").update(`${phone}:${code}`).digest("hex");
}

function buildFreeSatelliteLinks(lat: number, lng: number) {
  const latStr = lat.toFixed(5);
  const lngStr = lng.toFixed(5);
  const bbox = `${(lng - 0.12).toFixed(4)},${(lat - 0.12).toFixed(4)},${(lng + 0.12).toFixed(4)},${(lat + 0.12).toFixed(4)}`;
  const now = new Date();
  const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const toIso = now.toISOString().slice(0, 10) + "T23:59:59.999Z";
  const fromIso = twoWeeksAgo.toISOString().slice(0, 10) + "T00:00:00.000Z";
  return [
    {
      id: "copernicus",
      name: "Copernicus Browser (Latest Sentinel-2 NDVI)",
      description: "Latest near-day 10m ESA Sentinel-2 true-color & NDVI vegetation view.",
      url: `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${latStr}&lng=${lngStr}&themeId=DEFAULT-THEME&datasetId=S2_L2A_CDAS&fromTime=${encodeURIComponent(fromIso)}&toTime=${encodeURIComponent(toIso)}&layerId=3_NDVI`,
      tier: "Near-Day · 10m Sentinel-2 NDVI",
    },
    {
      id: "nasa_worldview",
      name: "NASA Worldview (Daily Satellite)",
      description: "Daily global VIIRS/MODIS satellite reflectance, thermal anomalies, and moisture.",
      url: `https://worldview.earthdata.nasa.gov/?v=${bbox}`,
      tier: "Daily Pass · Near Real-Time",
    },
    {
      id: "google_earth",
      name: "Google Earth Web",
      description: "High-resolution 3D terrain and latest aerial farm boundary inspection.",
      url: `https://earth.google.com/web/@${latStr},${lngStr},160a,750d,35y,0h,0t,0r`,
      tier: "Free · High-Res Aerial",
    },
    {
      id: "zoom_earth",
      name: "Zoom Earth Live Satellite",
      description: "Near real-time satellite cloud cover, rainfall radar, and wind tracking.",
      url: `https://zoom.earth/maps/satellite/#view=${latStr},${lngStr},14z`,
      tier: "Live · Weather & Clouds",
    },
    {
      id: "isro_bhuvan",
      name: "ISRO Bhuvan 2D",
      description: "Indian Space Research Organisation satellite & village cadastral map portal.",
      url: `https://bhuvan-app1.nrsc.gov.in/bhuvan2d/bhuvan/bhuvan2d.php`,
      tier: "Free · India Geo-Portal",
    },
    {
      id: "usgs_earthexplorer",
      name: "USGS EarthExplorer (Landsat)",
      description: "Latest & historical Landsat thermal and agricultural satellite archive.",
      url: `https://earthexplorer.usgs.gov/`,
      tier: "Free · Landsat Archive",
    },
  ];
}

let cachedEsriRelease: { date: string; fetchedAt: number } | null = null;
async function getLatestEsriReleaseDate(): Promise<string | null> {
  if (cachedEsriRelease && Date.now() - cachedEsriRelease.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedEsriRelease.date;
  }
  try {
    const res = await fetch(
      "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json",
      { headers: { "User-Agent": "DhartiPutra-Agritech/1.0" } }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, { itemTitle?: string }>;
    let latestDate = "";
    for (const entry of Object.values(data)) {
      const m = entry?.itemTitle?.match(/(\d{4}-\d{2}-\d{2})/);
      if (m && m[1] > latestDate) {
        latestDate = m[1];
      }
    }
    if (latestDate) {
      cachedEsriRelease = { date: latestDate, fetchedAt: Date.now() };
      return latestDate;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchLatestSentinelScene(lat: number, lng: number) {
  const queryStac = async (maxCloud: number) => {
    const res = await fetch("https://planetarycomputer.microsoft.com/api/stac/v1/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "DhartiPutra-Agritech/1.0",
      },
      body: JSON.stringify({
        collections: ["sentinel-2-l2a"],
        intersects: { type: "Point", coordinates: [lng, lat] },
        query: { "eo:cloud_cover": { lt: maxCloud } },
        limit: 1,
        sortby: [{ field: "properties.datetime", direction: "desc" }],
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      features?: Array<{
        id: string;
        properties?: {
          datetime?: string;
          "eo:cloud_cover"?: number;
          platform?: string;
        };
      }>;
    };
    return json.features?.[0] || null;
  };

  let feature = await queryStac(25);
  if (!feature) {
    feature = await queryStac(75);
  }
  if (!feature || !feature.properties?.datetime) {
    return null;
  }

  const dt = new Date(feature.properties.datetime);
  const diffDays = Math.max(0, Math.floor((Date.now() - dt.getTime()) / (24 * 60 * 60 * 1000)));
  return {
    itemId: feature.id,
    datetime: feature.properties.datetime,
    captureDate: feature.properties.datetime.slice(0, 10),
    daysAgo: diffDays,
    cloudCover: Number((feature.properties["eo:cloud_cover"] ?? 0).toFixed(1)),
    platform: feature.properties.platform || "Sentinel-2",
  };
}

function latLngToTileCoords(lat: number, lng: number, zoom: number) {
  const n = 1 << zoom;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lng + 180) / 360) * n)));
  const latRad = (lat * Math.PI) / 180;
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
    )
  );
  return { x, y };
}

async function fetchLatestDailyNasaPass(lat: number, lng: number) {
  const { x, y } = latLngToTileCoords(lat, lng, 8);
  const now = new Date();
  const candidates: string[] = [];
  for (let d = 0; d <= 3; d++) {
    const dt = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
    candidates.push(dt.toISOString().slice(0, 10));
  }

  const satellites = [
    {
      label: "NASA NOAA-21 VIIRS",
      trueColorLayer: "VIIRS_NOAA21_CorrectedReflectance_TrueColor",
      nirLayer: "VIIRS_NOAA21_CorrectedReflectance_BandsM11-I2-I1",
    },
    {
      label: "NASA NOAA-20 VIIRS",
      trueColorLayer: "VIIRS_NOAA20_CorrectedReflectance_TrueColor",
      nirLayer: "VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1",
    },
  ];

  for (let dayIdx = 0; dayIdx < candidates.length; dayIdx++) {
    const dateStr = candidates[dayIdx];
    for (const sat of satellites) {
      const testUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${sat.trueColorLayer}/default/${dateStr}/GoogleMapsCompatible_Level9/8/${y}/${x}.jpg`;
      try {
        const res = await fetch(testUrl, {
          method: "HEAD",
          headers: { "User-Agent": "DhartiPutra-Agritech/1.0" },
        });
        const len = Number(res.headers.get("content-length") || "0");
        if (res.ok && len > 2500) {
          return {
            captureDate: dateStr,
            daysAgo: dayIdx,
            ageLabel:
              dayIdx === 0
                ? "Today (<24h)"
                : dayIdx === 1
                ? "Yesterday (~24h ago)"
                : `${dayIdx} days ago (~${dayIdx * 24}h)`,
            satellite: sat.label,
            trueColorLayer: sat.trueColorLayer,
            nirLayer: sat.nirLayer,
          };
        }
      } catch {
        // Try next candidate
      }
    }
  }

  // Fallback to yesterday NOAA-20
  const yest = candidates[1];
  return {
    captureDate: yest,
    daysAgo: 1,
    ageLabel: "Within 48h",
    satellite: "NASA NOAA-20 VIIRS",
    trueColorLayer: "VIIRS_NOAA20_CorrectedReflectance_TrueColor",
    nirLayer: "VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1",
  };
}

async function fetchOpenMeteoAgro(lat: number, lng: number) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    current: [
      "temperature_2m",
      "relative_humidity_2m",
      "precipitation",
      "wind_speed_10m",
      "soil_temperature_0cm",
      "soil_moisture_0_to_1cm",
      "soil_moisture_3_to_9cm",
      "shortwave_radiation",
    ].join(","),
    daily: [
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_sum",
      "precipitation_probability_max",
      "et0_fao_evapotranspiration",
      "wind_speed_10m_max",
    ].join(","),
    timezone: "auto",
    forecast_days: "7",
  });

  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Weather telemetry request failed (${res.status})`);
  }
  return res.json();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "12mb" }));

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, service: "DhartiPutra.tech", developer: "SMD (Shree Momay Development)" });
  });

  // 0a. Live <=48h NASA NOAA-21/20 Pass + Latest 10m Sentinel-2 Scene & Esri Release Metadata
  app.get("/api/satellite/latest-scene", async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        res.status(400).json({ error: "Valid coordinates are required." });
        return;
      }
      const [dailyPass, sentinelScene, esriReleaseDate] = await Promise.all([
        fetchLatestDailyNasaPass(lat, lng),
        fetchLatestSentinelScene(lat, lng),
        getLatestEsriReleaseDate(),
      ]);
      res.json({
        dailyPass,
        sentinelScene,
        esriReleaseDate,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to look up latest satellite pass.";
      res.status(502).json({ error: message });
    }
  });

  // 0b. CORS-enabled Latest Satellite Tile Proxy (<=48h NASA NOAA-21/20 RGB & NIR-Red, Live Sentinel-2 RGB & NIR NDVI, Latest Esri, Google)
  app.get("/api/satellite/tile", async (req, res) => {
    try {
      const z = Number(req.query.z);
      const x = Number(req.query.x);
      const y = Number(req.query.y);
      const provider = String(req.query.provider || "google");
      const itemId = String(req.query.itemId || "");
      const dateParam = String(req.query.date || "");
      const layerParam = String(req.query.layer || "");

      if (
        !Number.isInteger(z) ||
        z < 0 ||
        z > 20 ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        y < 0 ||
        x >= 1 << z ||
        y >= 1 << z
      ) {
        res.status(400).json({ error: "Invalid tile coordinates." });
        return;
      }

      const validItemId = /^[A-Za-z0-9_.-]{10,120}$/.test(itemId);
      const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
        ? dateParam
        : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const allowedNasaLayers = new Set([
        "VIIRS_NOAA21_CorrectedReflectance_TrueColor",
        "VIIRS_NOAA20_CorrectedReflectance_TrueColor",
        "VIIRS_NOAA21_CorrectedReflectance_BandsM11-I2-I1",
        "VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1",
      ]);

      let upstreamUrl = "";
      if (provider === "google") {
        const sub = (x + y) % 4;
        upstreamUrl = `https://mt${sub}.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;
      } else if (provider === "esri") {
        upstreamUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
      } else if (provider === "sentinel") {
        upstreamUrl = `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/${z}/${y}/${x}.jpg`;
      } else if (provider === "sentinel_live") {
        if (!validItemId) {
          res.status(400).json({ error: "Valid Sentinel-2 itemId is required." });
          return;
        }
        upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(itemId)}/tiles/WebMercatorQuad/${z}/${x}/${y}@1x?assets=visual`;
      } else if (provider === "sentinel_ndvi") {
        if (!validItemId) {
          res.status(400).json({ error: "Valid Sentinel-2 itemId is required." });
          return;
        }
        upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(itemId)}/tiles/WebMercatorQuad/${z}/${x}/${y}@1x?assets=B08&assets=B04&asset_as_band=true&expression=(B08-B04)/(B08%2BB04)&rescale=-0.1,0.9&format=png`;
      } else if (provider === "nasa_viirs") {
        const targetLayer = allowedNasaLayers.has(layerParam)
          ? layerParam
          : "VIIRS_NOAA21_CorrectedReflectance_TrueColor";
        upstreamUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${targetLayer}/default/${safeDate}/GoogleMapsCompatible_Level9/${z}/${y}/${x}.jpg`;
      } else if (provider === "nasa_nir_48h") {
        const targetLayer = allowedNasaLayers.has(layerParam)
          ? layerParam
          : "VIIRS_NOAA21_CorrectedReflectance_BandsM11-I2-I1";
        upstreamUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${targetLayer}/default/${safeDate}/GoogleMapsCompatible_Level9/${z}/${y}/${x}.jpg`;
      } else {
        res.status(400).json({ error: "Unsupported satellite provider." });
        return;
      }

      const tileRes = await fetch(upstreamUrl, {
        headers: {
          "User-Agent": "DhartiPutra-Agritech/1.0",
        },
      });
      if (!tileRes.ok) {
        res.status(tileRes.status).end();
        return;
      }
      const contentType = tileRes.headers.get("content-type") || "image/jpeg";
      const buf = Buffer.from(await tileRes.arrayBuffer());
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // 1. Live Agricultural Weather & Soil Moisture (Open-Meteo)
  app.get("/api/weather", async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        res.status(400).json({ error: "Valid latitude and longitude coordinates are required." });
        return;
      }

      const data = await fetchOpenMeteoAgro(lat, lng);
      res.json({
        latitude: data.latitude,
        longitude: data.longitude,
        timezone: data.timezone,
        current: data.current,
        daily: data.daily,
        satelliteProviders: buildFreeSatelliteLinks(lat, lng),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to fetch agricultural weather.";
      res.status(502).json({ error: message });
    }
  });

  // 1b. Village / District Geocoding Search (OpenStreetMap Nominatim + Open-Meteo fallback)
  app.get("/api/geocode", async (req, res) => {
    try {
      const q = String(req.query.q ?? "").trim();
      if (q.length < 2) {
        res.status(400).json({ error: "Enter at least 2 characters to search a village or city." });
        return;
      }
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
      const geoRes = await fetch(geoUrl);
      if (!geoRes.ok) {
        throw new Error("Location lookup failed.");
      }
      const geoData = (await geoRes.json()) as {
        results?: Array<{
          name: string;
          admin1?: string;
          admin2?: string;
          country?: string;
          latitude: number;
          longitude: number;
        }>;
      };
      const results = (geoData.results || []).map((item) => ({
        name: item.name,
        region: [item.admin2, item.admin1, item.country].filter(Boolean).join(", "),
        lat: item.latitude,
        lng: item.longitude,
      }));
      res.json({ results });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Location search failed.";
      res.status(502).json({ error: message });
    }
  });

  // 2. Real Satellite & Agro-Telemetry Analysis
  app.post("/api/satellite/analyze", async (req, res) => {
    try {
      const { lat, lng, cropType, areaAcres, farmName, language } = req.body ?? {};
      const parsedLat = Number(lat);
      const parsedLng = Number(lng);
      const parsedArea = Number(areaAcres) || 2.5;

      if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng) || parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180) {
        res.status(400).json({ error: "Valid farm latitude and longitude are required." });
        return;
      }

      const agroData = await fetchOpenMeteoAgro(parsedLat, parsedLng);
      const current = agroData.current ?? {};
      const daily = agroData.daily ?? {};

      const soilMoistureSurface = typeof current.soil_moisture_0_to_1cm === "number" ? current.soil_moisture_0_to_1cm : 0.22;
      const soilMoistureRoot = typeof current.soil_moisture_3_to_9cm === "number" ? current.soil_moisture_3_to_9cm : 0.25;
      const et0 = Array.isArray(daily.et0_fao_evapotranspiration) ? Number(daily.et0_fao_evapotranspiration[0] ?? 4.2) : 4.2;
      const precipToday = Array.isArray(daily.precipitation_sum) ? Number(daily.precipitation_sum[0] ?? 0) : 0;
      const windSpeed = typeof current.wind_speed_10m === "number" ? current.wind_speed_10m : 8;
      const temp = typeof current.temperature_2m === "number" ? current.temperature_2m : 28;
      const humidity = typeof current.relative_humidity_2m === "number" ? current.relative_humidity_2m : 55;

      // Compute grounded moisture percentage (0..100) from Open-Meteo volumetric m3/m3 (0.05..0.50 typical range)
      const moistureIndex = Math.max(8, Math.min(96, Math.round((soilMoistureRoot / 0.45) * 100)));

      // Ask Gemini 4 Hydrogen for agronomic interpretation & spectral guidance
      const ai = getGeminiClient();
      const targetLang = typeof language === "string" && language.trim() ? language.trim() : "English";

      const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: `Analyze this farm parcel for satellite crop monitoring and irrigation planning:
Farm Name: ${String(farmName || "Farm Parcel").slice(0, 80)}
Crop: ${String(cropType || "Mixed Crop").slice(0, 60)}
Area: ${parsedArea} acres
Coordinates: ${parsedLat.toFixed(5)}, ${parsedLng.toFixed(5)}
Live Earth-Observation & Agro Telemetry (Open-Meteo):
- Surface Temperature: ${temp}°C
- Relative Humidity: ${humidity}%
- Wind Speed: ${windSpeed} km/h
- Root-Zone Soil Moisture (3-9cm): ${soilMoistureRoot.toFixed(3)} m³/m³ (${moistureIndex}% index)
- Surface Moisture (0-1cm): ${soilMoistureSurface.toFixed(3)} m³/m³
- Daily Evapotranspiration (ET0): ${et0} mm/day
- Daily Precipitation: ${precipToday} mm
- Solar Shortwave Radiation: ${current.shortwave_radiation ?? 0} W/m²

Provide realistic agronomic assessment in ${targetLang}. Estimate expected seasonal NDVI vigor range for this crop under these moisture/temperature conditions (be clear it is derived from agro-climatic modeling alongside visual satellite tile inspection), health status ('Optimal', 'Moderate Stress', or 'Critical Stress'), irrigation advice, spray window advice, and a concise 7-day action plan.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              estimatedNdvi: { type: Type.NUMBER, description: "Modeled NDVI index between 0.15 and 0.90" },
              healthStatus: { type: Type.STRING, description: "Exactly one of: Optimal, Moderate Stress, Critical Stress" },
              canopySummary: { type: Type.STRING, description: "2-3 sentence summary of canopy & moisture status" },
              irrigationAdvice: { type: Type.STRING, description: "Actionable irrigation guidance with liters/mm or timing" },
              sprayWindow: { type: Type.STRING, description: "Whether today is suitable for foliar spraying based on wind/rain" },
              actionItems: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "3 concise agronomic actions for the farmer",
              },
            },
            required: ["estimatedNdvi", "healthStatus", "canopySummary", "irrigationAdvice", "sprayWindow", "actionItems"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const allowedStatuses = ["Optimal", "Moderate Stress", "Critical Stress"];
      const normalizedStatus = allowedStatuses.includes(parsed.healthStatus) ? parsed.healthStatus : "Moderate Stress";
      const normalizedNdvi = Math.max(-0.2, Math.min(0.95, Number(parsed.estimatedNdvi) || 0.64));

      res.json({
        telemetry: {
          temperatureC: temp,
          humidityPct: humidity,
          windKmh: windSpeed,
          soilMoistureSurface,
          soilMoistureRoot,
          moistureIndex,
          evapotranspirationMm: et0,
          precipitationMm: precipToday,
          shortwaveRadiation: current.shortwave_radiation ?? 0,
        },
        analysis: {
          estimatedNdvi: Number(normalizedNdvi.toFixed(2)),
          healthStatus: normalizedStatus,
          canopySummary: parsed.canopySummary,
          irrigationAdvice: parsed.irrigationAdvice,
          sprayWindow: parsed.sprayWindow,
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.slice(0, 4) : [],
        },
        daily: agroData.daily,
        satelliteProviders: buildFreeSatelliteLinks(parsedLat, parsedLng),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Satellite analysis failed.";
      res.status(500).json({ error: message });
    }
  });

  // 3. Plant Disease Diagnosis from Photo (Gemini 4 Hydrogen Vision)
  app.post("/api/plant-disease", async (req, res) => {
    try {
      const { imageBase64, mimeType, cropName, symptoms, language } = req.body ?? {};
      if (typeof imageBase64 !== "string" || !imageBase64.length) {
        res.status(400).json({ error: "Please upload or capture a clear photo of the affected plant or leaf." });
        return;
      }
      if (imageBase64.length > 10_000_000) {
        res.status(400).json({ error: "Image is too large. Please upload an image smaller than 7 MB." });
        return;
      }

      const validMime = typeof mimeType === "string" && mimeType.startsWith("image/") ? mimeType : "image/jpeg";
      const targetLang = typeof language === "string" && language.trim() ? language.trim() : "English";
      const ai = getGeminiClient();

      const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: validMime,
                data: imageBase64,
              },
            },
            {
              text: `You are an expert Indian plant pathologist for DhartiPutra.tech. Examine this plant/leaf image carefully.
Crop stated by farmer: ${String(cropName || "Unknown crop").slice(0, 80)}
Farmer's symptom notes: ${String(symptoms || "None provided").slice(0, 500)}

Respond in ${targetLang}. Identify whether the leaf/plant appears healthy or shows a specific fungal, bacterial, viral, pest, or nutrient-deficiency condition. Give clear, practical treatment (both recommended chemical dosage and organic/bio-control alternative) and preventive measures suitable for Indian farming conditions.`,
            },
          ],
        },
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedCrop: { type: Type.STRING, description: "Identified crop species" },
              diseaseName: { type: Type.STRING, description: "Specific disease, pest, deficiency, or Healthy Crop" },
              confidence: { type: Type.NUMBER, description: "Diagnostic confidence percentage from 0 to 100" },
              severity: { type: Type.STRING, description: "Exactly one of: Healthy, Low, Moderate, High" },
              visualFindings: { type: Type.STRING, description: "What visual spots, lesions, chlorosis, or curling were observed" },
              treatment: { type: Type.STRING, description: "Recommended immediate treatment and safe spray dosage per liter/acre" },
              organicRemedy: { type: Type.STRING, description: "Neem oil, Trichoderma, or low-cost organic alternative" },
              preventiveSteps: { type: Type.STRING, description: "Field hygiene, spacing, and irrigation preventive steps" },
            },
            required: [
              "detectedCrop",
              "diseaseName",
              "confidence",
              "severity",
              "visualFindings",
              "treatment",
              "organicRemedy",
              "preventiveSteps",
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const validSeverities = ["Healthy", "Low", "Moderate", "High"];
      const severity = validSeverities.includes(parsed.severity) ? parsed.severity : "Moderate";
      const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 78)));

      res.json({
        detectedCrop: parsed.detectedCrop || cropName || "Crop Leaf",
        diseaseName: parsed.diseaseName || "Leaf Stress Assessment",
        confidence,
        severity,
        visualFindings: parsed.visualFindings || "",
        treatment: parsed.treatment || "",
        organicRemedy: parsed.organicRemedy || "",
        preventiveSteps: parsed.preventiveSteps || "",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Plant disease diagnosis failed.";
      res.status(500).json({ error: message });
    }
  });

  // 4. Mitra AI Agronomist Assistant
  app.post("/api/mitra/chat", async (req, res) => {
    try {
      const { message, history, farmContext, language } = req.body ?? {};
      if (typeof message !== "string" || !message.trim()) {
        res.status(400).json({ error: "Message cannot be empty." });
        return;
      }

      const targetLang = typeof language === "string" && language.trim() ? language.trim() : "English";
      const ai = getGeminiClient();

      const safeHistory = Array.isArray(history)
        ? history
            .slice(-8)
            .map((m: { role?: string; text?: string }) => `${m.role === "assistant" ? "Mitra" : "Farmer"}: ${String(m.text || "").slice(0, 600)}`)
            .join("\n")
        : "";

      const contextSummary = farmContext
        ? `Farmer Context: ${JSON.stringify(farmContext).slice(0, 800)}`
        : "No specific farm parcel selected.";

      const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: `${safeHistory ? `Previous conversation:\n${safeHistory}\n\n` : ""}${contextSummary}\n\nFarmer asks: ${message.trim().slice(0, 1500)}`,
        config: {
          systemInstruction: `You are Mitra, the friendly, knowledgeable AI agricultural assistant inside DhartiPutra.tech (developed by SMD - Shree Momay Development).
Always reply in ${targetLang}.
Give practical, accurate advice tailored to Indian agriculture: crop cycles (Kharif, Rabi, Zaid), soil NPK & organic manure, drip/flood irrigation, pest & disease IPM control, Mandi selling timing, and government schemes (PM-KISAN, PMFBY, Kisan Credit Card).
Keep responses structured, clear, respectful, and immediately actionable for a farmer. Do not invent fake live prices; advise checking the live Mandi Rates tab for local APMC quotes.`,
        },
      });

      res.json({
        reply: response.text ?? "I could not generate a response right now. Please try again.",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Mitra AI assistant request failed.";
      res.status(500).json({ error: message });
    }
  });

  // 5. OTP Verification Request & Verify (for Farmer Mobile Verification)
  app.post("/api/otp/request", (req, res) => {
    const rawPhone = String(req.body?.phone ?? "").trim();
    const cleaned = rawPhone.replace(/[^\d+]/g, "");
    if (cleaned.length < 10 || cleaned.length > 15) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number (e.g. +91 9876543210)." });
      return;
    }

    const code = String(crypto.randomInt(100000, 999999));
    otpStore.set(cleaned, {
      codeHash: hashOtp(cleaned, code),
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
    });

    res.json({
      ok: true,
      phone: cleaned,
      expiresInSeconds: 300,
      // Returned for in-app verification preview when no external SMS gateway is connected
      verificationPreviewCode: code,
    });
  });

  app.post("/api/otp/verify", (req, res) => {
    const rawPhone = String(req.body?.phone ?? "").trim();
    const cleaned = rawPhone.replace(/[^\d+]/g, "");
    const code = String(req.body?.code ?? "").trim();

    const record = otpStore.get(cleaned);
    if (!record) {
      res.status(400).json({ error: "No active OTP found for this number. Please request a new code." });
      return;
    }
    if (Date.now() > record.expiresAt) {
      otpStore.delete(cleaned);
      res.status(400).json({ error: "OTP has expired. Please request a fresh code." });
      return;
    }
    if (record.attempts >= 5) {
      otpStore.delete(cleaned);
      res.status(429).json({ error: "Too many incorrect attempts. Please request a new OTP." });
      return;
    }

    record.attempts += 1;
    if (hashOtp(cleaned, code) !== record.codeHash) {
      res.status(400).json({ error: "Incorrect 6-digit OTP code. Please check and try again." });
      return;
    }

    otpStore.delete(cleaned);
    res.json({ ok: true, verified: true, phone: cleaned });
  });

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`DhartiPutra.tech server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start DhartiPutra.tech server:", err);
  process.exit(1);
});
