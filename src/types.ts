export type AppLanguage = "English" | "Hindi" | "Gujarati";

export type AppSection =
  | "overview"
  | "satellite"
  | "disease"
  | "mitra"
  | "kisan"
  | "admin";

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  village?: string;
  district?: string;
  state?: string;
  primaryCrop?: string;
  landAcres?: number;
  role: "farmer" | "admin";
  otpVerified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminGrant {
  uid: string;
  email: string;
  grantedBy: string;
  createdAt?: unknown;
}

export interface FarmParcel {
  id: string;
  ownerId: string;
  name: string;
  cropType: string;
  areaAcres: number;
  lat: number;
  lng: number;
  soilType?: string;
  irrigationType?: string;
  lastNdvi: number;
  moistureIndex: number;
  healthStatus: "Optimal" | "Moderate Stress" | "Critical Stress";
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiseaseScan {
  id: string;
  ownerId: string;
  farmerName?: string;
  cropName: string;
  symptoms?: string;
  diseaseName: string;
  confidence: number;
  severity: "Low" | "Moderate" | "High" | "Healthy";
  treatment: string;
  preventiveSteps?: string;
  status: "diagnosed" | "reviewed" | "resolved";
  adminNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KhataEntry {
  id: string;
  ownerId: string;
  type: "expense" | "income";
  category: string;
  title: string;
  amountInr: number;
  cropName?: string;
  entryDate: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MandiRate {
  id: string;
  commodity: string;
  variety?: string;
  market: string;
  state: string;
  minPrice: number;
  maxPrice: number;
  modalPrice: number;
  unit: string;
  changePct?: number;
  isActive: boolean;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface GovScheme {
  id: string;
  title: string;
  ministry?: string;
  benefit: string;
  eligibility?: string;
  officialUrl?: string;
  category: string;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface AdvisoryBroadcast {
  id: string;
  title: string;
  region: string;
  severity: "Info" | "Watch" | "Urgent";
  message: string;
  authorEmail?: string;
  isActive: boolean;
  createdAt?: unknown;
}

export interface SatelliteProviderLink {
  id: string;
  name: string;
  description: string;
  url: string;
  tier: string;
}

export interface SatelliteAnalysisResponse {
  telemetry: {
    temperatureC: number;
    humidityPct: number;
    windKmh: number;
    soilMoistureSurface: number;
    soilMoistureRoot: number;
    moistureIndex: number;
    evapotranspirationMm: number;
    precipitationMm: number;
    shortwaveRadiation: number;
  };
  analysis: {
    estimatedNdvi: number;
    healthStatus: "Optimal" | "Moderate Stress" | "Critical Stress";
    canopySummary: string;
    irrigationAdvice: string;
    sprayWindow: string;
    actionItems: string[];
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
  satelliteProviders: SatelliteProviderLink[];
}
