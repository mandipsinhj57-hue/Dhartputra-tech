import React, { useEffect, useMemo, useState } from "react";
import {
  Calculator,
  CloudRain,
  ExternalLink,
  IndianRupee,
  Landmark,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db, handleFirestoreError, makeDocId, OperationType } from "../lib/firebase";
import { CROP_NPK_SPECS } from "../data/catalogDefaults";
import type {
  AdvisoryBroadcast,
  GovScheme,
  KhataEntry,
  MandiRate,
} from "../types";

interface KisanBhaiSuiteProps {
  uid: string | null;
  mandiRates: MandiRate[];
  govSchemes: GovScheme[];
  advisories: AdvisoryBroadcast[];
  khataEntries: KhataEntry[];
  defaultLat: number;
  defaultLng: number;
  onRequireAuth: () => void;
}

type KisanTab = "mandi" | "weather" | "calculator" | "khata" | "schemes";

interface WeatherPayload {
  timezone: string;
  current: {
    temperature_2m: number;
    relative_humidity_2m: number;
    precipitation: number;
    wind_speed_10m: number;
    soil_moisture_3_to_9cm: number;
  };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max: number[];
    et0_fao_evapotranspiration: number[];
    wind_speed_10m_max: number[];
  };
}

export const KisanBhaiSuite: React.FC<KisanBhaiSuiteProps> = ({
  uid,
  mandiRates,
  govSchemes,
  advisories,
  khataEntries,
  defaultLat,
  defaultLng,
  onRequireAuth,
}) => {
  const [activeTab, setActiveTab] = useState<KisanTab>("mandi");

  // Mandi filters
  const [mandiSearch, setMandiSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("All States");

  // Weather state
  const [weatherLat, setWeatherLat] = useState(String(defaultLat));
  const [weatherLng, setWeatherLng] = useState(String(defaultLng));
  const [weather, setWeather] = useState<WeatherPayload | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  // Fertilizer Calculator state
  const [selectedCrop, setSelectedCrop] = useState(CROP_NPK_SPECS[0].crop);
  const [landValue, setLandValue] = useState("2");
  const [landUnit, setLandUnit] = useState<"Acre" | "Hectare" | "Bigha">("Acre");

  // Khata state
  const [khataType, setKhataType] = useState<"expense" | "income">("expense");
  const [khataCategory, setKhataCategory] = useState("Seeds & Nursery");
  const [khataTitle, setKhataTitle] = useState("");
  const [khataAmount, setKhataAmount] = useState("");
  const [khataCrop, setKhataCrop] = useState("Cotton");
  const [khataDate, setKhataDate] = useState(new Date().toISOString().slice(0, 10));
  const [khataSaving, setKhataSaving] = useState(false);

  const loadWeather = async () => {
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const res = await fetch(
        `/api/weather?lat=${encodeURIComponent(weatherLat)}&lng=${encodeURIComponent(weatherLng)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Weather fetch failed.");
      setWeather(data as WeatherPayload);
    } catch (err) {
      setWeatherError(err instanceof Error ? err.message : "Could not load weather forecast.");
    } finally {
      setWeatherLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "weather" && !weather && !weatherLoading) {
      void loadWeather();
    }
  }, [activeTab]);

  // Mandi derived filters
  const states = useMemo(() => {
    const s = Array.from(new Set(mandiRates.map((r) => r.state))).sort();
    return ["All States", ...s];
  }, [mandiRates]);

  const filteredMandi = useMemo(() => {
    const q = mandiSearch.trim().toLowerCase();
    return mandiRates.filter((r) => {
      const matchesState = stateFilter === "All States" || r.state === stateFilter;
      const matchesQuery =
        !q ||
        r.commodity.toLowerCase().includes(q) ||
        r.market.toLowerCase().includes(q) ||
        (r.variety || "").toLowerCase().includes(q);
      return matchesState && matchesQuery;
    });
  }, [mandiRates, mandiSearch, stateFilter]);

  // Fertilizer calculations
  const npkSpec = CROP_NPK_SPECS.find((c) => c.crop === selectedCrop) || CROP_NPK_SPECS[0];
  const acresFactor = useMemo(() => {
    const val = Math.max(0, Number(landValue) || 0);
    if (landUnit === "Hectare") return val * 2.47105;
    if (landUnit === "Bigha") return val * 0.4; // standard Gujarat/Western India 16-guntha bigha
    return val;
  }, [landValue, landUnit]);

  const calcResult = useMemo(() => {
    const nTotal = npkSpec.nKgPerAcre * acresFactor;
    const pTotal = npkSpec.pKgPerAcre * acresFactor;
    const kTotal = npkSpec.kKgPerAcre * acresFactor;
    const seedKg = npkSpec.seedKgPerAcre * acresFactor;

    // Practical commercial fertilizer conversion:
    // DAP (18% N, 46% P2O5), MOP (60% K2O), Urea (46% N)
    const dapKg = pTotal / 0.46;
    const nFromDap = dapKg * 0.18;
    const remainingN = Math.max(0, nTotal - nFromDap);
    const ureaKg = remainingN / 0.46;
    const mopKg = kTotal / 0.6;

    return {
      acres: acresFactor,
      seedKg,
      ureaKg,
      ureaBags: ureaKg / 45,
      dapKg,
      dapBags: dapKg / 50,
      mopKg,
      mopBags: mopKg / 50,
    };
  }, [npkSpec, acresFactor]);

  // Khata summary
  const khataSummary = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const item of khataEntries) {
      if (item.type === "income") income += item.amountInr;
      else expense += item.amountInr;
    }
    return { income, expense, net: income - expense };
  }, [khataEntries]);

  const handleAddKhata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid) {
      onRequireAuth();
      return;
    }
    const amt = Number(khataAmount);
    if (!khataTitle.trim() || !Number.isFinite(amt) || amt < 0) return;

    setKhataSaving(true);
    const id = makeDocId("khata");
    const path = `khata_entries/${id}`;
    try {
      await setDoc(doc(db, "khata_entries", id), {
        ownerId: uid,
        type: khataType,
        category: khataCategory.slice(0, 60),
        title: khataTitle.trim().slice(0, 120),
        amountInr: amt,
        cropName: khataCrop.trim().slice(0, 60),
        entryDate: khataDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setKhataTitle("");
      setKhataAmount("");
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setKhataSaving(false);
    }
  };

  const handleDeleteKhata = async (id: string) => {
    const path = `khata_entries/${id}`;
    try {
      await deleteDoc(doc(db, "khata_entries", id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Kisan Bhai Sub-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#DCE3DD] pb-5">
        <div>
          <p className="text-xs font-medium text-[#4A594E]">
            Complete Kisan Bhai Toolkit · Mandi · Weather · NPK · Khata · Schemes
          </p>
          <h2 className="text-2xl md:text-3xl font-semibold text-[#111914] mt-1">
            Kisan Bhai Agritech Suite
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EDF1EE] rounded-lg">
          {[
            { id: "mandi", label: "Mandi Rates" },
            { id: "weather", label: "7-Day Weather" },
            { id: "calculator", label: "NPK Calculator" },
            { id: "khata", label: "Kisan Khata" },
            { id: "schemes", label: "Schemes & Alerts" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as KisanTab)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? "bg-white text-[#111914] shadow-sm"
                  : "text-[#4A594E] hover:text-[#111914]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. MANDI RATES */}
      {activeTab === "mandi" && (
        <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-[#111914]">APMC Mandi Commodity Rates</h3>
              <p className="text-xs text-[#4A594E]">
                Live modal prices published and moderated from the DhartiPutra Admin Panel.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#4A594E] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={mandiSearch}
                  onChange={(e) => setMandiSearch(e.target.value)}
                  placeholder="Search crop or Mandi..."
                  className="pl-9 pr-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                />
              </div>
              <select
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg bg-white focus:outline-none focus:border-[#14532D]"
              >
                {states.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE3DD] text-xs text-[#4A594E]">
                  <th className="py-2.5 pr-4 font-medium">Commodity &amp; Variety</th>
                  <th className="py-2.5 px-4 font-medium">APMC Market</th>
                  <th className="py-2.5 px-4 font-medium text-right">Min Price</th>
                  <th className="py-2.5 px-4 font-medium text-right">Max Price</th>
                  <th className="py-2.5 px-4 font-medium text-right">Modal Rate</th>
                  <th className="py-2.5 pl-4 font-medium text-right">Trend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3DD]">
                {filteredMandi.map((rate) => {
                  const up = (rate.changePct ?? 0) >= 0;
                  return (
                    <tr key={rate.id} className="hover:bg-[#F6F8F6] transition-colors">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-[#111914]">{rate.commodity}</div>
                        <div className="text-xs text-[#4A594E]">{rate.variety || "FAQ Grade"}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-[#111914]">{rate.market}</div>
                        <div className="text-xs text-[#4A594E]">{rate.state}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#4A594E]">
                        Rs {rate.minPrice.toLocaleString("en-IN")}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[#4A594E]">
                        Rs {rate.maxPrice.toLocaleString("en-IN")}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#111914]">
                        Rs {rate.modalPrice.toLocaleString("en-IN")}{" "}
                        <span className="text-xs font-normal text-[#4A594E]">/qtl</span>
                      </td>
                      <td className="py-3 pl-4 text-right font-mono text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            up ? "text-emerald-700" : "text-red-700"
                          }`}
                        >
                          {up ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5" />
                          )}
                          {up ? "+" : ""}
                          {(rate.changePct ?? 0).toFixed(1)}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {filteredMandi.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm text-[#4A594E]">
                      No Mandi rates match your search filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. LIVE 7-DAY AGRO WEATHER */}
      {activeTab === "weather" && (
        <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-[#111914]">
                7-Day Agricultural Weather &amp; Spray Window
              </h3>
              <p className="text-xs text-[#4A594E]">
                Live forecast including evapotranspiration (ET0) and wind conditions via Open-Meteo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                step="0.01"
                value={weatherLat}
                onChange={(e) => setWeatherLat(e.target.value)}
                className="w-28 px-3 py-1.5 text-sm border border-[#DCE3DD] rounded-lg font-mono"
                aria-label="Weather latitude"
              />
              <input
                type="number"
                step="0.01"
                value={weatherLng}
                onChange={(e) => setWeatherLng(e.target.value)}
                className="w-28 px-3 py-1.5 text-sm border border-[#DCE3DD] rounded-lg font-mono"
                aria-label="Weather longitude"
              />
              <button
                onClick={() => void loadWeather()}
                disabled={weatherLoading}
                className="px-4 py-1.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg cursor-pointer whitespace-nowrap"
              >
                {weatherLoading ? "Loading..." : "Update Forecast"}
              </button>
            </div>
          </div>

          {weatherError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
              {weatherError}
            </div>
          )}

          {weather && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
                <div>
                  <div className="text-xs text-[#4A594E]">Current Temp</div>
                  <div className="text-xl font-semibold font-mono text-[#111914]">
                    {weather.current.temperature_2m}°C
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#4A594E]">Relative Humidity</div>
                  <div className="text-xl font-semibold font-mono text-[#111914]">
                    {weather.current.relative_humidity_2m}%
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#4A594E]">Wind Speed</div>
                  <div className="text-xl font-semibold font-mono text-[#111914]">
                    {weather.current.wind_speed_10m} km/h
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#4A594E]">Spray Suitability</div>
                  <div
                    className={`text-sm font-semibold mt-1 ${
                      weather.current.wind_speed_10m < 14 && weather.current.precipitation === 0
                        ? "text-emerald-700"
                        : "text-amber-700"
                    }`}
                  >
                    {weather.current.wind_speed_10m < 14 && weather.current.precipitation === 0
                      ? "Suitable Now"
                      : "Hold Spray (Wind/Rain)"}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE3DD] text-xs text-[#4A594E]">
                      <th className="py-2.5 pr-4 font-medium">Date</th>
                      <th className="py-2.5 px-4 font-medium text-right">Min / Max °C</th>
                      <th className="py-2.5 px-4 font-medium text-right">Rain Prob</th>
                      <th className="py-2.5 px-4 font-medium text-right">Rainfall (mm)</th>
                      <th className="py-2.5 px-4 font-medium text-right">ET0 Loss (mm)</th>
                      <th className="py-2.5 pl-4 font-medium text-right">Max Wind</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE3DD]">
                    {weather.daily.time.map((dateStr, idx) => (
                      <tr key={dateStr} className="hover:bg-[#F6F8F6]">
                        <td className="py-3 pr-4 font-mono text-[#111914]">{dateStr}</td>
                        <td className="py-3 px-4 text-right font-mono">
                          {weather.daily.temperature_2m_min[idx]}° / {weather.daily.temperature_2m_max[idx]}°
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {weather.daily.precipitation_probability_max[idx]}%
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {weather.daily.precipitation_sum[idx]} mm
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {weather.daily.et0_fao_evapotranspiration[idx]} mm
                        </td>
                        <td className="py-3 pl-4 text-right font-mono">
                          {weather.daily.wind_speed_10m_max[idx]} km/h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* 3. FERTILIZER & SEED CALCULATOR */}
      {activeTab === "calculator" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Calculator className="w-5 h-5 text-[#14532D]" />
              <h3 className="text-lg font-semibold text-[#111914]">
                NPK Fertilizer &amp; Seed Calculator
              </h3>
            </div>
            <p className="text-xs text-[#4A594E]">
              Calculate exact commercial Urea, DAP, and MOP bag requirements from ICAR/SAU crop recommendations.
            </p>

            <div>
              <label className="block text-xs font-medium text-[#4A594E] mb-1">Select Crop</label>
              <select
                value={selectedCrop}
                onChange={(e) => setSelectedCrop(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg bg-white focus:outline-none focus:border-[#14532D]"
              >
                {CROP_NPK_SPECS.map((spec) => (
                  <option key={spec.crop} value={spec.crop}>
                    {spec.crop} ({spec.season})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">Farm Area</label>
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  value={landValue}
                  onChange={(e) => setLandValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg font-mono focus:outline-none focus:border-[#14532D]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">Unit</label>
                <select
                  value={landUnit}
                  onChange={(e) => setLandUnit(e.target.value as "Acre" | "Hectare" | "Bigha")}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg bg-white focus:outline-none focus:border-[#14532D]"
                >
                  <option value="Acre">Acre</option>
                  <option value="Hectare">Hectare</option>
                  <option value="Bigha">Bigha (16 Guntha)</option>
                </select>
              </div>
            </div>

            <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg text-xs text-[#4A594E] space-y-1">
              <div>Recommended Spacing: <span className="font-medium text-[#111914]">{npkSpec.spacing}</span></div>
              <div>Crop Duration: <span className="font-medium text-[#111914]">{npkSpec.durationDays}</span></div>
              <div>Converted Area: <span className="font-mono font-medium text-[#111914]">{calcResult.acres.toFixed(2)} Acres</span></div>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-6">
            <h3 className="text-lg font-semibold text-[#111914]">
              Required Farm Inputs for {landValue || 0} {landUnit}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
                <div className="text-xs text-[#4A594E]">DAP (18-46-0) Basal Dose</div>
                <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                  {calcResult.dapKg.toFixed(1)} kg
                </div>
                <div className="text-xs text-[#14532D] font-mono mt-0.5">
                  ~{calcResult.dapBags.toFixed(1)} bags (50 kg each)
                </div>
              </div>

              <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
                <div className="text-xs text-[#4A594E]">Urea (46% N) Split Dose</div>
                <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                  {calcResult.ureaKg.toFixed(1)} kg
                </div>
                <div className="text-xs text-[#14532D] font-mono mt-0.5">
                  ~{calcResult.ureaBags.toFixed(1)} bags (45 kg each)
                </div>
              </div>

              <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
                <div className="text-xs text-[#4A594E]">MOP (60% Potash)</div>
                <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                  {calcResult.mopKg.toFixed(1)} kg
                </div>
                <div className="text-xs text-[#14532D] font-mono mt-0.5">
                  ~{calcResult.mopBags.toFixed(1)} bags (50 kg each)
                </div>
              </div>

              <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
                <div className="text-xs text-[#4A594E]">Recommended Seed Quantity</div>
                <div className="text-2xl font-semibold font-mono text-[#111914] mt-1">
                  {calcResult.seedKg.toFixed(1)} kg
                </div>
                <div className="text-xs text-[#4A594E] mt-0.5">
                  Certified germination &ge; 85%
                </div>
              </div>
            </div>

            <p className="text-xs text-[#4A594E] leading-relaxed">
              Apply full DAP and MOP at sowing as basal dose. Split Urea into 2–3 top dressings (25 days, 50 days, and flowering stage) after soil moisture check.
            </p>
          </div>
        </div>
      )}

      {/* 4. KISAN KHATA (FARM INCOME & EXPENSE LEDGER) */}
      {activeTab === "khata" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-[#DCE3DD] rounded-xl p-5">
              <div className="text-xs text-[#4A594E]">Total Harvest Income</div>
              <div className="text-2xl font-semibold font-mono text-emerald-700 mt-1">
                Rs {khataSummary.income.toLocaleString("en-IN")}
              </div>
            </div>
            <div className="bg-white border border-[#DCE3DD] rounded-xl p-5">
              <div className="text-xs text-[#4A594E]">Total Farm Expenses</div>
              <div className="text-2xl font-semibold font-mono text-red-700 mt-1">
                Rs {khataSummary.expense.toLocaleString("en-IN")}
              </div>
            </div>
            <div className="bg-white border border-[#DCE3DD] rounded-xl p-5">
              <div className="text-xs text-[#4A594E]">Net Farm Balance</div>
              <div
                className={`text-2xl font-semibold font-mono mt-1 ${
                  khataSummary.net >= 0 ? "text-[#111914]" : "text-red-700"
                }`}
              >
                Rs {khataSummary.net.toLocaleString("en-IN")}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleAddKhata}
              className="lg:col-span-4 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <IndianRupee className="w-5 h-5 text-[#14532D]" />
                <h3 className="text-lg font-semibold text-[#111914]">Log Khata Entry</h3>
              </div>

              <div className="grid grid-cols-2 gap-2 p-1 bg-[#EDF1EE] rounded-lg">
                <button
                  type="button"
                  onClick={() => setKhataType("expense")}
                  className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    khataType === "expense" ? "bg-white text-[#111914] shadow-sm" : "text-[#4A594E]"
                  }`}
                >
                  Expense (Kharch)
                </button>
                <button
                  type="button"
                  onClick={() => setKhataType("income")}
                  className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    khataType === "income" ? "bg-white text-[#111914] shadow-sm" : "text-[#4A594E]"
                  }`}
                >
                  Income (Aavak)
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">Category</label>
                <select
                  value={khataCategory}
                  onChange={(e) => setKhataCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg bg-white"
                >
                  <option>Seeds &amp; Nursery</option>
                  <option>Fertilizer &amp; Bio-Inputs</option>
                  <option>Pesticide &amp; Spray</option>
                  <option>Tractor &amp; Labour</option>
                  <option>Irrigation &amp; Electricity</option>
                  <option>Mandi Crop Sale</option>
                  <option>Govt Subsidy Credit</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">Description</label>
                <input
                  type="text"
                  required
                  value={khataTitle}
                  onChange={(e) => setKhataTitle(e.target.value)}
                  placeholder="e.g. 4 Bags DAP + Labour"
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">Amount (Rs)</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={khataAmount}
                    onChange={(e) => setKhataAmount(e.target.value)}
                    placeholder="5400"
                    className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">Crop</label>
                  <input
                    type="text"
                    value={khataCrop}
                    onChange={(e) => setKhataCrop(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4A594E] mb-1">Date</label>
                <input
                  type="date"
                  value={khataDate}
                  onChange={(e) => setKhataDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={khataSaving}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {uid ? (khataSaving ? "Saving..." : "Save Khata Entry") : "Sign In to Save Khata"}
              </button>
            </form>

            <div className="lg:col-span-8 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
              <h3 className="text-lg font-semibold text-[#111914]">Farm Ledger History</h3>
              {khataEntries.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#4A594E] border border-dashed border-[#DCE3DD] rounded-lg">
                  No Khata entries yet. Record your seed, fertilizer, labour, or Mandi sale entries on the left.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#DCE3DD] text-xs text-[#4A594E]">
                        <th className="py-2.5 pr-4 font-medium">Date</th>
                        <th className="py-2.5 px-4 font-medium">Entry</th>
                        <th className="py-2.5 px-4 font-medium">Crop</th>
                        <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                        <th className="py-2.5 pl-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3DD]">
                      {khataEntries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-[#F6F8F6]">
                          <td className="py-3 pr-4 font-mono text-xs text-[#4A594E]">
                            {entry.entryDate}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-[#111914]">{entry.title}</div>
                            <div className="text-xs text-[#4A594E]">{entry.category}</div>
                          </td>
                          <td className="py-3 px-4 text-[#4A594E]">{entry.cropName || "General"}</td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-semibold ${
                              entry.type === "income" ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            {entry.type === "income" ? "+" : "-"}Rs{" "}
                            {entry.amountInr.toLocaleString("en-IN")}
                          </td>
                          <td className="py-3 pl-4 text-right">
                            <button
                              onClick={() => void handleDeleteKhata(entry.id)}
                              className="p-1.5 text-[#4A594E] hover:text-red-700 cursor-pointer"
                              aria-label={`Delete ${entry.title}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. GOVERNMENT SCHEMES & REGIONAL ADVISORIES */}
      {activeTab === "schemes" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Landmark className="w-5 h-5 text-[#14532D]" />
              <h3 className="text-lg font-semibold text-[#111914]">
                Government Farmer Schemes &amp; Subsidies
              </h3>
            </div>
            <div className="divide-y divide-[#DCE3DD]">
              {govSchemes.map((scheme) => (
                <div key={scheme.id} className="py-4 space-y-1.5">
                  <div className="text-xs text-[#4A594E]">
                    {scheme.category} · {scheme.ministry || "Government of India"}
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <h4 className="text-base font-semibold text-[#111914]">{scheme.title}</h4>
                    {scheme.officialUrl && (
                      <a
                        href={scheme.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline whitespace-nowrap shrink-0"
                      >
                        Official Portal <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  <p className="text-sm text-[#4A594E] leading-relaxed">{scheme.benefit}</p>
                  {scheme.eligibility && (
                    <p className="text-xs text-[#4A594E]">
                      Eligibility: {scheme.eligibility}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <CloudRain className="w-5 h-5 text-[#14532D]" />
              <h3 className="text-lg font-semibold text-[#111914]">
                Regional Crop &amp; Weather Advisories
              </h3>
            </div>
            <div className="space-y-3">
              {advisories.map((adv) => (
                <div
                  key={adv.id}
                  className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#4A594E]">{adv.region}</span>
                    <span
                      className={`font-semibold ${
                        adv.severity === "Urgent"
                          ? "text-red-700"
                          : adv.severity === "Watch"
                          ? "text-amber-700"
                          : "text-emerald-700"
                      }`}
                    >
                      {adv.severity}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[#111914]">{adv.title}</div>
                  <p className="text-xs text-[#4A594E] leading-relaxed">{adv.message}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
