import React, { useEffect, useState } from "react";
import {
  Bell,
  CheckCircle2,
  Database,
  ExternalLink,
  Landmark,
  Leaf,
  Lock,
  Plus,
  Satellite,
  Shield,
  Store,
  Trash2,
  Users,
} from "lucide-react";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  makeDocId,
  OperationType,
  signInWithGoogle,
} from "../lib/firebase";
import {
  DEFAULT_ADVISORIES_SEED,
  DEFAULT_MANDI_SEED,
  DEFAULT_SCHEMES_SEED,
} from "../data/catalogDefaults";
import type {
  AdvisoryBroadcast,
  DiseaseScan,
  FarmParcel,
  GovScheme,
  MandiRate,
  UserProfile,
} from "../types";

interface ExternalAdminPanelProps {
  userEmail: string | null;
  userUid: string | null;
  isAdmin: boolean;
  onExitAdminMode?: () => void;
  isStandaloneWindow: boolean;
}

type AdminSection =
  | "dashboard"
  | "farmers"
  | "diseases"
  | "mandi"
  | "schemes"
  | "farms";

export const ExternalAdminPanel: React.FC<ExternalAdminPanelProps> = ({
  userEmail,
  userUid,
  isAdmin,
  onExitAdminMode,
  isStandaloneWindow,
}) => {
  const [section, setSection] = useState<AdminSection>("dashboard");
  const [loading, setLoading] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [farmers, setFarmers] = useState<UserProfile[]>([]);
  const [scans, setScans] = useState<DiseaseScan[]>([]);
  const [mandis, setMandis] = useState<MandiRate[]>([]);
  const [schemes, setSchemes] = useState<GovScheme[]>([]);
  const [advisories, setAdvisories] = useState<AdvisoryBroadcast[]>([]);
  const [farms, setFarms] = useState<FarmParcel[]>([]);

  // Disease review edit state
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // New Mandi Form
  const [commodity, setCommodity] = useState("");
  const [variety, setVariety] = useState("");
  const [market, setMarket] = useState("");
  const [stateName, setStateName] = useState("Gujarat");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [modalPrice, setModalPrice] = useState("");
  const [changePct, setChangePct] = useState("1.2");

  // New Scheme Form
  const [schemeTitle, setSchemeTitle] = useState("");
  const [schemeCategory, setSchemeCategory] = useState("Subsidy");
  const [schemeBenefit, setSchemeBenefit] = useState("");
  const [schemeUrl, setSchemeUrl] = useState("https://pmkisan.gov.in/");

  // New Advisory Form
  const [advTitle, setAdvTitle] = useState("");
  const [advRegion, setAdvRegion] = useState("All Districts");
  const [advSeverity, setAdvSeverity] = useState<"Info" | "Watch" | "Urgent">("Watch");
  const [advMessage, setAdvMessage] = useState("");

  const loadAllAdminData = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [uSnap, sSnap, mSnap, gSnap, aSnap, fSnap] = await Promise.all([
        getDocs(query(collection(db, "users"), limit(100))),
        getDocs(query(collection(db, "disease_scans"), limit(100))),
        getDocs(query(collection(db, "mandi_rates"), limit(100))),
        getDocs(query(collection(db, "gov_schemes"), limit(50))),
        getDocs(query(collection(db, "advisories"), limit(50))),
        getDocs(query(collection(db, "farms"), limit(100))),
      ]);

      setFarmers(uSnap.docs.map((d) => d.data() as UserProfile));
      setScans(sSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DiseaseScan)));
      setMandis(mSnap.docs.map((d) => ({ id: d.id, ...d.data() } as MandiRate)));
      setSchemes(gSnap.docs.map((d) => ({ id: d.id, ...d.data() } as GovScheme)));
      setAdvisories(aSnap.docs.map((d) => ({ id: d.id, ...d.data() } as AdvisoryBroadcast)));
      setFarms(fSnap.docs.map((d) => ({ id: d.id, ...d.data() } as FarmParcel)));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, "admin_dashboard");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void loadAllAdminData();
    }
  }, [isAdmin]);

  const handleSeedStarterCatalog = async () => {
    setLoading(true);
    setStatusBanner(null);
    try {
      for (const m of DEFAULT_MANDI_SEED) {
        const { id, ...rest } = m;
        await setDoc(doc(db, "mandi_rates", id), {
          ...rest,
          updatedBy: userUid || "admin",
          updatedAt: serverTimestamp(),
        });
      }
      for (const s of DEFAULT_SCHEMES_SEED) {
        const { id, ...rest } = s;
        await setDoc(doc(db, "gov_schemes", id), {
          ...rest,
          updatedAt: serverTimestamp(),
        });
      }
      for (const a of DEFAULT_ADVISORIES_SEED) {
        const { id, ...rest } = a;
        await setDoc(doc(db, "advisories", id), {
          ...rest,
          createdAt: serverTimestamp(),
        });
      }
      setStatusBanner("Starter Mandi Rates, Government Schemes, and Advisories published to Firestore.");
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, "catalog_seed");
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateScanReview = async (
    scan: DiseaseScan,
    nextStatus: "reviewed" | "resolved"
  ) => {
    const path = `disease_scans/${scan.id}`;
    try {
      await updateDoc(doc(db, "disease_scans", scan.id), {
        status: nextStatus,
        adminNotes: (reviewNotes[scan.id] ?? scan.adminNotes ?? "Verified by SMD Agronomist.").slice(0, 600),
        updatedAt: serverTimestamp(),
      });
      setStatusBanner(`Scan for ${scan.cropName} marked as ${nextStatus}.`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleGrantAdmin = async (farmer: UserProfile) => {
    if (!userUid) return;
    const path = `admins/${farmer.uid}`;
    try {
      await setDoc(doc(db, "admins", farmer.uid), {
        uid: farmer.uid,
        email: farmer.email,
        grantedBy: userUid,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "users", farmer.uid), {
        role: "admin",
        updatedAt: serverTimestamp(),
      });
      setStatusBanner(`Admin access granted to ${farmer.email}.`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const handleCreateMandiRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeDocId("mandi");
    const path = `mandi_rates/${id}`;
    try {
      await setDoc(doc(db, "mandi_rates", id), {
        commodity: commodity.trim().slice(0, 80),
        variety: variety.trim().slice(0, 80) || "Standard",
        market: market.trim().slice(0, 100),
        state: stateName.trim().slice(0, 60),
        minPrice: Number(minPrice) || 0,
        maxPrice: Number(maxPrice) || 0,
        modalPrice: Number(modalPrice) || 0,
        unit: "Rs / Quintal",
        changePct: Number(changePct) || 0,
        isActive: true,
        updatedBy: userUid || "admin",
        updatedAt: serverTimestamp(),
      });
      setCommodity("");
      setVariety("");
      setMarket("");
      setMinPrice("");
      setMaxPrice("");
      setModalPrice("");
      setStatusBanner("New Mandi rate published.");
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleToggleMandiActive = async (rate: MandiRate) => {
    const path = `mandi_rates/${rate.id}`;
    try {
      await updateDoc(doc(db, "mandi_rates", rate.id), {
        isActive: !rate.isActive,
        updatedBy: userUid || "admin",
        updatedAt: serverTimestamp(),
      });
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleDeleteMandi = async (id: string) => {
    const path = `mandi_rates/${id}`;
    try {
      await deleteDoc(doc(db, "mandi_rates", id));
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleCreateScheme = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeDocId("scheme");
    const path = `gov_schemes/${id}`;
    try {
      await setDoc(doc(db, "gov_schemes", id), {
        title: schemeTitle.trim().slice(0, 140),
        ministry: "Ministry of Agriculture & State Dept",
        category: schemeCategory.slice(0, 60),
        benefit: schemeBenefit.trim().slice(0, 400),
        officialUrl: schemeUrl.trim().slice(0, 300),
        isActive: true,
        updatedAt: serverTimestamp(),
      });
      setSchemeTitle("");
      setSchemeBenefit("");
      setStatusBanner("Government scheme published.");
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleCreateAdvisory = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = makeDocId("adv");
    const path = `advisories/${id}`;
    try {
      await setDoc(doc(db, "advisories", id), {
        title: advTitle.trim().slice(0, 140),
        region: advRegion.trim().slice(0, 100),
        severity: advSeverity,
        message: advMessage.trim().slice(0, 1000),
        authorEmail: userEmail || BOOTSTRAPPED_ADMIN_EMAIL,
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setAdvTitle("");
      setAdvMessage("");
      setStatusBanner("Regional advisory broadcast sent.");
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleDeleteScheme = async (id: string) => {
    try {
      await deleteDoc(doc(db, "gov_schemes", id));
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `gov_schemes/${id}`);
    }
  };

  const handleDeleteAdvisory = async (id: string) => {
    try {
      await deleteDoc(doc(db, "advisories", id));
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `advisories/${id}`);
    }
  };

  // Unauthorized or Signed-out Gate
  if (!userEmail || !isAdmin) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#DCE3DD] rounded-xl p-8 space-y-5">
          <div className="flex items-center gap-3 text-[#14532D]">
            <Shield className="w-6 h-6 shrink-0" />
            <h2 className="text-xl font-semibold text-[#111914]">
              External Admin Control Panel
            </h2>
          </div>
          <p className="text-sm text-[#4A594E] leading-relaxed">
            This dedicated administration console for DhartiPutra.tech is protected by Firebase Role-Based Security Rules. Sign in with the authorized administrator account ({BOOTSTRAPPED_ADMIN_EMAIL}) to manage farmers, disease reviews, Mandi prices, schemes, and satellite telemetry.
          </p>
          {statusBanner && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {statusBanner}
            </div>
          )}
          {userEmail && !isAdmin && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              Currently signed in as <span className="font-semibold">{userEmail}</span>, which does not have administrator privileges.
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {!userEmail && (
              <button
                onClick={async () => {
                  setLoading(true);
                  setStatusBanner(null);
                  try {
                    await signInWithGoogle();
                  } catch (err) {
                    setStatusBanner(
                      err instanceof Error
                        ? err.message
                        : "Admin Google Sign-In failed. Please allow popups and try again."
                    );
                  } finally {
                    setLoading(false);
                  }
                }}
                disabled={loading}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg cursor-pointer disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {loading ? "Signing in..." : "Admin Google Sign-In"}
              </button>
            )}
            {onExitAdminMode && (
              <button
                onClick={onExitAdminMode}
                className="px-4 py-2.5 text-sm font-medium border border-[#DCE3DD] rounded-lg hover:bg-[#EDF1EE] cursor-pointer"
              >
                Return to Farmer App
              </button>
            )}
          </div>
          <div className="pt-3 border-t border-[#DCE3DD] text-xs text-[#4A594E]">
            Developed by SMD · Shree Momay Development
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0F1712] text-stone-100 flex flex-col lg:flex-row">
      {/* Dedicated External Admin Sidebar */}
      <aside className="lg:w-64 bg-[#141F18] border-b lg:border-b-0 lg:border-r border-white/10 p-5 flex flex-col justify-between shrink-0">
        <div className="space-y-6">
          <div>
            <div className="text-lg font-semibold font-display text-white">
              DhartiPutra Admin
            </div>
            <div className="text-xs text-emerald-400/90 mt-0.5">
              SMD Operations Console
            </div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto">
            {[
              { id: "dashboard", label: "Overview", icon: Database },
              { id: "farmers", label: "Farmers & OTP", icon: Users },
              { id: "diseases", label: "Disease Queue", icon: Leaf },
              { id: "mandi", label: "Mandi Publisher", icon: Store },
              { id: "schemes", label: "Schemes & Alerts", icon: Landmark },
              { id: "farms", label: "Satellite Parcels", icon: Satellite },
            ].map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id as AdminSection)}
                  className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? "bg-emerald-700 text-white"
                      : "text-stone-300 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block space-y-3 pt-6 border-t border-white/10 text-xs">
          <div className="text-stone-400 truncate">{userEmail}</div>
          <div className="text-stone-400">
            Shree Momay Development (SMD)
          </div>
          {!isStandaloneWindow && (
            <a
              href="/admin"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-emerald-400 hover:underline"
            >
              Open External Window <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {onExitAdminMode && (
            <button
              onClick={onExitAdminMode}
              className="w-full py-2 px-3 bg-white/10 hover:bg-white/15 text-white rounded-lg text-xs font-medium cursor-pointer"
            >
              Back to Farmer Workspace
            </button>
          )}
        </div>
      </aside>

      {/* Admin Main Content Viewport */}
      <main className="flex-1 p-6 lg:p-8 space-y-6 overflow-x-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <div className="text-xs text-stone-400">
              DhartiPutra.tech / Admin Console / {section.toUpperCase()}
            </div>
            <h1 className="text-2xl font-semibold text-white mt-0.5">
              {section === "dashboard" && "Executive Operations Overview"}
              {section === "farmers" && "Registered Farmers & OTP Verification"}
              {section === "diseases" && "Plant Disease Reports & Agronomist Review"}
              {section === "mandi" && "APMC Mandi Rate Management"}
              {section === "schemes" && "Government Schemes & Regional Broadcasts"}
              {section === "farms" && "Monitored Satellite Farm Parcels"}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void handleSeedStarterCatalog()}
              disabled={loading}
              className="px-3.5 py-2 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              Publish Starter Catalog
            </button>
            <button
              onClick={() => void loadAllAdminData()}
              disabled={loading}
              className="px-3.5 py-2 text-xs font-medium bg-white/10 hover:bg-white/15 text-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              {loading ? "Refreshing..." : "Refresh Data"}
            </button>
          </div>
        </div>

        {statusBanner && (
          <div className="p-3 bg-emerald-950/70 border border-emerald-700/60 rounded-lg text-sm text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusBanner}</span>
          </div>
        )}

        {/* OVERVIEW KPI STRIP */}
        {section === "dashboard" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 bg-[#141F18] border border-white/10 rounded-xl">
                <div className="text-xs text-stone-400">Registered Farmers</div>
                <div className="text-3xl font-semibold font-mono text-white mt-1">
                  {farmers.length}
                </div>
                <div className="text-xs text-emerald-400 mt-1">
                  {farmers.filter((f) => f.otpVerified).length} OTP Verified
                </div>
              </div>
              <div className="p-5 bg-[#141F18] border border-white/10 rounded-xl">
                <div className="text-xs text-stone-400">Monitored Parcels</div>
                <div className="text-3xl font-semibold font-mono text-white mt-1">
                  {farms.length}
                </div>
                <div className="text-xs text-stone-400 mt-1 font-mono">
                  {farms.reduce((acc, f) => acc + (f.areaAcres || 0), 0).toFixed(1)} Total Acres
                </div>
              </div>
              <div className="p-5 bg-[#141F18] border border-white/10 rounded-xl">
                <div className="text-xs text-stone-400">Disease Scans Pending</div>
                <div className="text-3xl font-semibold font-mono text-amber-400 mt-1">
                  {scans.filter((s) => s.status === "diagnosed").length}
                </div>
                <div className="text-xs text-stone-400 mt-1">
                  {scans.length} Total Scans
                </div>
              </div>
              <div className="p-5 bg-[#141F18] border border-white/10 rounded-xl">
                <div className="text-xs text-stone-400">Active Mandi Listings</div>
                <div className="text-3xl font-semibold font-mono text-white mt-1">
                  {mandis.filter((m) => m.isActive).length}
                </div>
                <div className="text-xs text-stone-400 mt-1">
                  {schemes.length} Schemes · {advisories.length} Alerts
                </div>
              </div>
            </div>

            <div className="p-6 bg-[#141F18] border border-white/10 rounded-xl space-y-3">
              <h3 className="text-base font-semibold text-white">
                Standalone External Admin Link
              </h3>
              <p className="text-sm text-stone-300 leading-relaxed">
                Bookmark or share the direct external Admin Panel URL below. Any authorized admin who opens this link enters the full-screen SMD Operations Console directly.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <code className="px-3 py-2 bg-black/40 border border-white/10 rounded-lg text-xs font-mono text-emerald-300">
                  {`${window.location.origin}/admin`}
                </code>
                <a
                  href="/admin"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/10 hover:bg-white/15 rounded-lg text-white"
                >
                  Launch in New Tab <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* FARMERS DIRECTORY */}
        {section === "farmers" && (
          <div className="bg-[#141F18] border border-white/10 rounded-xl p-6 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs text-stone-400">
                  <th className="py-2.5 pr-4">Farmer</th>
                  <th className="py-2.5 px-4">Location</th>
                  <th className="py-2.5 px-4">Phone &amp; OTP</th>
                  <th className="py-2.5 px-4">Crop / Acres</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {farmers.map((f) => (
                  <tr key={f.uid} className="hover:bg-white/5">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-white">{f.displayName}</div>
                      <div className="text-xs text-stone-400">{f.email}</div>
                    </td>
                    <td className="py-3 px-4 text-stone-300">
                      {[f.village, f.district, f.state].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs text-stone-200">{f.phone || "Not set"}</div>
                      <div className={`text-xs ${f.otpVerified ? "text-emerald-400" : "text-amber-400"}`}>
                        {f.otpVerified ? "OTP Verified" : "Pending OTP"}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-stone-300 font-mono text-xs">
                      {f.primaryCrop || "—"} · {f.landAcres ?? 0} ac
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-stone-200">
                      {f.role}
                    </td>
                    <td className="py-3 pl-4 text-right">
                      {f.role !== "admin" && (
                        <button
                          onClick={() => void handleGrantAdmin(f)}
                          className="px-2.5 py-1 text-xs bg-white/10 hover:bg-emerald-700 text-white rounded-md cursor-pointer"
                        >
                          Promote Admin
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {farmers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-stone-400">
                      No farmer profiles recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* DISEASE SCAN QUEUE */}
        {section === "diseases" && (
          <div className="space-y-4">
            {scans.length === 0 ? (
              <div className="p-8 bg-[#141F18] border border-white/10 rounded-xl text-center text-sm text-stone-400">
                No plant disease scans submitted yet.
              </div>
            ) : (
              scans.map((scan) => (
                <div
                  key={scan.id}
                  className="bg-[#141F18] border border-white/10 rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-xs text-stone-400">
                        Farmer: {scan.farmerName || scan.ownerId} · Crop: {scan.cropName} · Confidence{" "}
                        <span className="font-mono">{scan.confidence}%</span>
                      </div>
                      <h3 className="text-base font-semibold text-white mt-0.5">
                        {scan.diseaseName} ({scan.severity} Severity)
                      </h3>
                    </div>
                    <span className="text-xs font-mono text-emerald-400">
                      Status: {scan.status}
                    </span>
                  </div>
                  <p className="text-xs text-stone-300 leading-relaxed">{scan.treatment}</p>

                  <div className="flex flex-col sm:flex-row gap-2 pt-2">
                    <input
                      type="text"
                      value={reviewNotes[scan.id] ?? scan.adminNotes ?? ""}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [scan.id]: e.target.value }))
                      }
                      placeholder="Add agronomist verification note..."
                      className="flex-1 px-3 py-2 text-xs bg-black/30 border border-white/10 rounded-lg text-white focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      onClick={() => void handleUpdateScanReview(scan, "reviewed")}
                      className="px-3 py-2 text-xs font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Mark Reviewed
                    </button>
                    <button
                      onClick={() => void handleUpdateScanReview(scan, "resolved")}
                      className="px-3 py-2 text-xs font-medium bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Mark Resolved
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* MANDI PUBLISHER */}
        {section === "mandi" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleCreateMandiRate}
              className="lg:col-span-4 bg-[#141F18] border border-white/10 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                Add Mandi Commodity Rate
              </h3>
              <input
                type="text"
                required
                value={commodity}
                onChange={(e) => setCommodity(e.target.value)}
                placeholder="Commodity (e.g. Cotton)"
                className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
              />
              <input
                type="text"
                value={variety}
                onChange={(e) => setVariety(e.target.value)}
                placeholder="Variety (e.g. Shankar-6)"
                className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={market}
                  onChange={(e) => setMarket(e.target.value)}
                  placeholder="APMC Market"
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
                <input
                  type="text"
                  required
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  placeholder="State"
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  required
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  placeholder="Min Rs"
                  className="w-full px-2.5 py-2 text-sm bg-black/30 border border-white/10 rounded-lg font-mono text-white"
                />
                <input
                  type="number"
                  required
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="Max Rs"
                  className="w-full px-2.5 py-2 text-sm bg-black/30 border border-white/10 rounded-lg font-mono text-white"
                />
                <input
                  type="number"
                  required
                  value={modalPrice}
                  onChange={(e) => setModalPrice(e.target.value)}
                  placeholder="Modal Rs"
                  className="w-full px-2.5 py-2 text-sm bg-black/30 border border-white/10 rounded-lg font-mono text-white"
                />
              </div>
              <input
                type="number"
                step="0.1"
                value={changePct}
                onChange={(e) => setChangePct(e.target.value)}
                placeholder="Daily % change (e.g. 1.5)"
                className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg font-mono text-white"
              />
              <button
                type="submit"
                className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium rounded-lg cursor-pointer"
              >
                Publish Mandi Rate
              </button>
            </form>

            <div className="lg:col-span-8 bg-[#141F18] border border-white/10 rounded-xl p-5 overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-xs text-stone-400">
                    <th className="py-2 pr-4">Commodity</th>
                    <th className="py-2 px-4">APMC</th>
                    <th className="py-2 px-4 text-right">Modal Rs</th>
                    <th className="py-2 px-4">Visibility</th>
                    <th className="py-2 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {mandis.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium text-white">{m.commodity}</div>
                        <div className="text-xs text-stone-400">{m.variety}</div>
                      </td>
                      <td className="py-3 px-4 text-stone-300">
                        {m.market}, {m.state}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-white">
                        Rs {m.modalPrice.toLocaleString("en-IN")}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          onClick={() => void handleToggleMandiActive(m)}
                          className={`text-xs font-medium cursor-pointer ${
                            m.isActive ? "text-emerald-400" : "text-stone-400"
                          }`}
                        >
                          {m.isActive ? "Active" : "Hidden"}
                        </button>
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <button
                          onClick={() => void handleDeleteMandi(m.id)}
                          className="p-1.5 text-stone-400 hover:text-red-400 cursor-pointer"
                          aria-label={`Delete ${m.commodity}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SCHEMES & ADVISORIES */}
        {section === "schemes" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#141F18] border border-white/10 rounded-xl p-5 space-y-4">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-400" />
                Publish Government Scheme
              </h3>
              <form onSubmit={handleCreateScheme} className="space-y-3">
                <input
                  type="text"
                  required
                  value={schemeTitle}
                  onChange={(e) => setSchemeTitle(e.target.value)}
                  placeholder="Scheme Title"
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={schemeCategory}
                    onChange={(e) => setSchemeCategory(e.target.value)}
                    placeholder="Category"
                    className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                  />
                  <input
                    type="url"
                    value={schemeUrl}
                    onChange={(e) => setSchemeUrl(e.target.value)}
                    placeholder="Official URL"
                    className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                  />
                </div>
                <textarea
                  required
                  rows={2}
                  value={schemeBenefit}
                  onChange={(e) => setSchemeBenefit(e.target.value)}
                  placeholder="Benefit summary..."
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg cursor-pointer"
                >
                  Publish Scheme
                </button>
              </form>

              <div className="divide-y divide-white/10 pt-2">
                {schemes.map((s) => (
                  <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">{s.title}</div>
                      <div className="text-xs text-stone-400">{s.category}</div>
                    </div>
                    <button
                      onClick={() => void handleDeleteScheme(s.id)}
                      className="p-1.5 text-stone-400 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#141F18] border border-white/10 rounded-xl p-5 space-y-4">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-400" />
                Broadcast Regional Advisory
              </h3>
              <form onSubmit={handleCreateAdvisory} className="space-y-3">
                <input
                  type="text"
                  required
                  value={advTitle}
                  onChange={(e) => setAdvTitle(e.target.value)}
                  placeholder="Advisory Headline"
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={advRegion}
                    onChange={(e) => setAdvRegion(e.target.value)}
                    placeholder="Region / District"
                    className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                  />
                  <select
                    value={advSeverity}
                    onChange={(e) =>
                      setAdvSeverity(e.target.value as "Info" | "Watch" | "Urgent")
                    }
                    className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                  >
                    <option value="Info">Info</option>
                    <option value="Watch">Watch</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
                <textarea
                  required
                  rows={2}
                  value={advMessage}
                  onChange={(e) => setAdvMessage(e.target.value)}
                  placeholder="Advisory message for farmers..."
                  className="w-full px-3 py-2 text-sm bg-black/30 border border-white/10 rounded-lg text-white"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg cursor-pointer"
                >
                  Send Advisory Broadcast
                </button>
              </form>

              <div className="divide-y divide-white/10 pt-2">
                {advisories.map((a) => (
                  <div key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">{a.title}</div>
                      <div className="text-xs text-stone-400">
                        {a.region} · {a.severity}
                      </div>
                    </div>
                    <button
                      onClick={() => void handleDeleteAdvisory(a.id)}
                      className="p-1.5 text-stone-400 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* SATELLITE PARCEL MONITOR */}
        {section === "farms" && (
          <div className="bg-[#141F18] border border-white/10 rounded-xl p-6 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs text-stone-400">
                  <th className="py-2.5 pr-4">Farm Parcel</th>
                  <th className="py-2.5 px-4">Crop</th>
                  <th className="py-2.5 px-4 text-right">Coordinates</th>
                  <th className="py-2.5 px-4 text-right">Acres</th>
                  <th className="py-2.5 px-4 text-right">NDVI</th>
                  <th className="py-2.5 px-4 text-right">Moisture</th>
                  <th className="py-2.5 pl-4">Health Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {farms.map((farm) => (
                  <tr key={farm.id}>
                    <td className="py-3 pr-4 font-medium text-white">{farm.name}</td>
                    <td className="py-3 px-4 text-stone-300">{farm.cropType}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-stone-400">
                      {farm.lat.toFixed(4)}, {farm.lng.toFixed(4)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono">{farm.areaAcres}</td>
                    <td className="py-3 px-4 text-right font-mono">{farm.lastNdvi.toFixed(2)}</td>
                    <td className="py-3 px-4 text-right font-mono">{farm.moistureIndex}%</td>
                    <td className="py-3 pl-4 text-xs font-medium text-emerald-400">
                      {farm.healthStatus}
                    </td>
                  </tr>
                ))}
                {farms.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-stone-400">
                      No satellite farm parcels saved yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
};
