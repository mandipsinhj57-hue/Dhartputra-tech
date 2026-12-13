import React, { useRef, useState } from "react";
import { Camera, CheckCircle2, Leaf, Upload, AlertCircle } from "lucide-react";
import { doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db, handleFirestoreError, makeDocId, OperationType } from "../lib/firebase";
import type { AppLanguage, DiseaseScan } from "../types";

interface PlantDiseaseScannerProps {
  uid: string | null;
  farmerName: string;
  scans: DiseaseScan[];
  language: AppLanguage;
  onRequireAuth: () => void;
}

interface DiagnosisOutput {
  detectedCrop: string;
  diseaseName: string;
  confidence: number;
  severity: "Healthy" | "Low" | "Moderate" | "High";
  visualFindings: string;
  treatment: string;
  organicRemedy: string;
  preventiveSteps: string;
}

const SAMPLE_LEAF_URL = "/src/assets/images/crop_leaf_sample_1797135338620.jpg";

export const PlantDiseaseScanner: React.FC<PlantDiseaseScannerProps> = ({
  uid,
  farmerName,
  scans,
  language,
  onRequireAuth,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string>(SAMPLE_LEAF_URL);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>("image/jpeg");
  const [cropName, setCropName] = useState("Maize / Corn");
  const [symptoms, setSymptoms] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisOutput | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSavedNotice(false);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const parts = dataUrl.split(",");
      if (parts.length === 2) {
        setPreviewUrl(dataUrl);
        setImageBase64(parts[1]);
        setMimeType(file.type || "image/jpeg");
      }
    };
    reader.readAsDataURL(file);
  };

  const loadSampleAsBase64 = async (): Promise<{ base64: string; mime: string }> => {
    if (imageBase64) {
      return { base64: imageBase64, mime: mimeType };
    }
    const res = await fetch(SAMPLE_LEAF_URL);
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = String(reader.result || "");
        const base64 = dataUrl.split(",")[1] || "";
        resolve({ base64, mime: blob.type || "image/jpeg" });
      };
      reader.onerror = () => reject(new Error("Could not read sample leaf photo."));
      reader.readAsDataURL(blob);
    });
  };

  const handleDiagnose = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSavedNotice(false);

    try {
      const { base64, mime } = await loadSampleAsBase64();
      const res = await fetch("/api/plant-disease", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: mime,
          cropName,
          symptoms,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Plant disease diagnosis failed.");
      }

      setDiagnosis(data as DiagnosisOutput);

      // Persist to Firestore if user is signed in
      if (uid) {
        const scanId = makeDocId("scan");
        const path = `disease_scans/${scanId}`;
        try {
          await setDoc(doc(db, "disease_scans", scanId), {
            ownerId: uid,
            farmerName: farmerName.slice(0, 100),
            cropName: String(data.detectedCrop || cropName).slice(0, 80),
            symptoms: symptoms.slice(0, 600),
            diseaseName: String(data.diseaseName).slice(0, 120),
            confidence: Number(data.confidence) || 80,
            severity: data.severity || "Moderate",
            treatment: String(data.treatment).slice(0, 1200),
            preventiveSteps: String(data.preventiveSteps || "").slice(0, 1000),
            status: "diagnosed",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setSavedNotice(true);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze plant photo.");
    } finally {
      setLoading(false);
    }
  };

  const handleMarkResolved = async (scanId: string) => {
    const path = `disease_scans/${scanId}`;
    try {
      await updateDoc(doc(db, "disease_scans", scanId), {
        status: "resolved",
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#DCE3DD] pb-5">
        <div>
          <p className="text-xs font-medium text-[#4A594E]">
            Plant Pathology Vision · Chemical &amp; Organic Treatment Protocol
          </p>
          <h2 className="text-2xl md:text-3xl font-semibold text-[#111914] mt-1">
            Plant Disease Detection from Photo
          </h2>
        </div>
        <div className="text-xs text-[#4A594E]">
          Output Language: <span className="font-semibold text-[#111914]">{language}</span>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex items-start gap-2.5">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Upload & Input Form */}
        <form
          onSubmit={handleDiagnose}
          className="lg:col-span-5 bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-5 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="relative rounded-lg overflow-hidden border border-[#DCE3DD] bg-[#EDF1EE] aspect-[4/3]">
              <img
                src={previewUrl}
                alt="Selected crop leaf for disease diagnosis"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium border border-[#DCE3DD] bg-white hover:bg-[#EDF1EE] text-[#111914] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Upload Leaf Photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewUrl(SAMPLE_LEAF_URL);
                  setImageBase64(null);
                  setCropName("Maize / Corn");
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#4A594E] hover:text-[#111914] border border-[#DCE3DD] rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                Use Sample Leaf
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4A594E] mb-1">
                Crop Name
              </label>
              <input
                type="text"
                value={cropName}
                onChange={(e) => setCropName(e.target.value)}
                placeholder="e.g. Cotton, Tomato, Wheat, Groundnut"
                className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#4A594E] mb-1">
                Observed Symptoms (Optional)
              </label>
              <textarea
                rows={3}
                value={symptoms}
                onChange={(e) => setSymptoms(e.target.value)}
                placeholder="Yellow spots on lower leaves, curling edges, white powder..."
                className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
          >
            <Leaf className="w-4 h-4" />
            {loading ? "Inspecting Leaf Photo..." : "Diagnose Plant Disease"}
          </button>
        </form>

        {/* Diagnosis Result Panel */}
        <div className="lg:col-span-7 bg-white border border-[#DCE3DD] rounded-xl p-6 flex flex-col justify-between">
          {!diagnosis ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-6 space-y-3">
              <Leaf className="w-10 h-10 text-[#14532D]/60" />
              <h3 className="text-lg font-semibold text-[#111914]">
                Ready for Crop Pathology Inspection
              </h3>
              <p className="text-sm text-[#4A594E] max-w-md">
                Upload a clear daylight photograph of the affected leaf, stem, or fruit. DhartiPutra.tech identifies fungal blights, pests, and nutrient deficiencies with treatment dosages.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#DCE3DD] pb-4">
                <div>
                  <div className="text-xs text-[#4A594E]">
                    Detected Crop: {diagnosis.detectedCrop} · Confidence{" "}
                    <span className="font-mono font-semibold text-[#111914]">
                      {diagnosis.confidence}%
                    </span>
                  </div>
                  <h3 className="text-xl font-semibold text-[#111914] mt-0.5">
                    {diagnosis.diseaseName}
                  </h3>
                </div>
                <div className="text-sm font-semibold">
                  Severity:{" "}
                  <span
                    className={
                      diagnosis.severity === "Healthy" || diagnosis.severity === "Low"
                        ? "text-emerald-700"
                        : diagnosis.severity === "Moderate"
                        ? "text-amber-700"
                        : "text-red-700"
                    }
                  >
                    {diagnosis.severity}
                  </span>
                </div>
              </div>

              {savedNotice && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Diagnosis saved to your Farm Disease History and visible to Agronomist Admins for review.</span>
                </div>
              )}

              <div className="space-y-4 text-sm">
                <div>
                  <h4 className="font-semibold text-[#111914]">Visual Findings</h4>
                  <p className="text-[#4A594E] mt-1 leading-relaxed">
                    {diagnosis.visualFindings}
                  </p>
                </div>

                <div>
                  <h4 className="font-semibold text-[#111914]">Recommended Treatment &amp; Dosage</h4>
                  <p className="text-[#4A594E] mt-1 leading-relaxed">
                    {diagnosis.treatment}
                  </p>
                </div>

                <div>
                  <h4 className="font-semibold text-[#111914]">Organic / Bio-Control Alternative</h4>
                  <p className="text-[#4A594E] mt-1 leading-relaxed">
                    {diagnosis.organicRemedy}
                  </p>
                </div>

                <div>
                  <h4 className="font-semibold text-[#111914]">Preventive Field Steps</h4>
                  <p className="text-[#4A594E] mt-1 leading-relaxed">
                    {diagnosis.preventiveSteps}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Saved Disease Scan History */}
      <div className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-[#111914]">Recent Plant Disease Scans</h3>
            <p className="text-xs text-[#4A594E]">
              Track diagnosed crops, agronomist review notes, and mark resolved once treated.
            </p>
          </div>
          {!uid && (
            <button
              onClick={onRequireAuth}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg cursor-pointer whitespace-nowrap"
            >
              Sign In to Save Scans
            </button>
          )}
        </div>

        {scans.length === 0 ? (
          <div className="py-8 text-center text-sm text-[#4A594E] border border-dashed border-[#DCE3DD] rounded-lg">
            No disease scans recorded yet. Upload a leaf photo above to run your first scan.
          </div>
        ) : (
          <div className="divide-y divide-[#DCE3DD]">
            {scans.map((scan) => (
              <div
                key={scan.id}
                className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="text-xs text-[#4A594E]">
                    {scan.cropName} · Confidence{" "}
                    <span className="font-mono">{scan.confidence}%</span> · Severity{" "}
                    <span className="font-medium text-[#111914]">{scan.severity}</span> · Status{" "}
                    <span className="font-medium text-[#14532D]">{scan.status}</span>
                  </div>
                  <div className="text-sm font-semibold text-[#111914]">{scan.diseaseName}</div>
                  <p className="text-xs text-[#4A594E] max-w-3xl">{scan.treatment}</p>
                  {scan.adminNotes && (
                    <p className="text-xs text-emerald-800 bg-emerald-50 px-2.5 py-1.5 rounded-md inline-block mt-1">
                      Agronomist Note: {scan.adminNotes}
                    </p>
                  )}
                </div>

                {scan.status !== "resolved" && (
                  <button
                    onClick={() => handleMarkResolved(scan.id)}
                    className="px-3 py-1.5 text-xs font-medium border border-[#DCE3DD] rounded-lg hover:bg-[#EDF1EE] transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-center"
                  >
                    Mark Treated / Resolved
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
