import React, { useEffect, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import {
  ArrowRight,
  Camera,
  ExternalLink,
  LogOut,
  MessageSquare,
  Satellite,
  ShieldCheck,
  Store,
} from "lucide-react";
import {
  auth,
  checkIsAdminUser,
  db,
  ensureUserProfile,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from "./lib/firebase";
import {
  DEFAULT_ADVISORIES_SEED,
  DEFAULT_MANDI_SEED,
  DEFAULT_SCHEMES_SEED,
  FREE_SATELLITE_PROVIDERS,
} from "./data/catalogDefaults";
import { AuthGateModal } from "./components/AuthGateModal";
import { SatelliteAnalyzer } from "./components/SatelliteAnalyzer";
import { PlantDiseaseScanner } from "./components/PlantDiseaseScanner";
import { MitraAssistant } from "./components/MitraAssistant";
import { KisanBhaiSuite } from "./components/KisanBhaiSuite";
import { ExternalAdminPanel } from "./components/ExternalAdminPanel";
import type {
  AdvisoryBroadcast,
  AppLanguage,
  AppSection,
  DiseaseScan,
  FarmParcel,
  GovScheme,
  KhataEntry,
  MandiRate,
  UserProfile,
} from "./types";

const UI_COPY: Record<
  AppLanguage,
  {
    heroKicker: string;
    heroTitle: string;
    heroSub: string;
    ctaSat: string;
    ctaScan: string;
    navHome: string;
    navSat: string;
    navScan: string;
    navMitra: string;
    navKisan: string;
    cardSatTitle: string;
    cardSatDesc: string;
    cardScanTitle: string;
    cardScanDesc: string;
    cardMitraTitle: string;
    cardMitraDesc: string;
    cardKisanTitle: string;
    cardKisanDesc: string;
    gateTitle: string;
    gateSub: string;
    gateBtn: string;
    gateLoading: string;
    gateSigningCheck: string;
  }
> = {
  English: {
    heroKicker: "DhartiPutra.tech · Developed by SMD (Shree Momay Development)",
    heroTitle: "Simple Satellite & AI Farming Tools",
    heroSub:
      "Check your farm on clear HD satellite imagery, draw your field boundary, inspect live NDVI crop health, scan plant leaves, and track Mandi rates in one clean place.",
    ctaSat: "Open Satellite Map",
    ctaScan: "Scan Plant Photo",
    navHome: "Home",
    navSat: "Satellite",
    navScan: "Plant Scan",
    navMitra: "Mitra AI",
    navKisan: "Kisan Bhai",
    cardSatTitle: "Satellite & NDVI Map",
    cardSatDesc: "Draw your farm boundary on clear HD satellite, then view live NDVI health & soil moisture.",
    cardScanTitle: "Plant Disease Photo",
    cardScanDesc: "Upload a leaf picture for instant disease name, spray dosage, and organic treatment.",
    cardMitraTitle: "Mitra AI Assistant",
    cardMitraDesc: "Chat in English, Hindi, or Gujarati for fertilizer, irrigation, and pest help.",
    cardKisanTitle: "Kisan Bhai Suite",
    cardKisanDesc: "APMC Mandi prices, 7-day spray weather, NPK calculator, Khata, and Govt schemes.",
    gateTitle: "Sign in with Google to continue",
    gateSub:
      "Google Sign-In is required to access satellite farm maps, live NDVI crop health, plant disease diagnosis, Mitra AI, and your saved Kisan Bhai records.",
    gateBtn: "Continue with Google",
    gateLoading: "Connecting Google Account...",
    gateSigningCheck: "Checking your Google account...",
  },
  Hindi: {
    heroKicker: "DhartiPutra.tech · SMD (Shree Momay Development) द्वारा निर्मित",
    heroTitle: "सैटेलाइट और AI से खेती की आसान जानकारी",
    heroSub:
      "साफ HD सैटेलाइट मैप पर खेत की सीमा बनाएं, लाइव NDVI स्वास्थ्य देखें, पत्तियों की फोटो से रोग पहचानें और मंडी भाव देखें।",
    ctaSat: "सैटेलाइट मैप खोलें",
    ctaScan: "पौधे की फोटो जांचें",
    navHome: "होम",
    navSat: "सैटेलाइट",
    navScan: "रोग जांच",
    navMitra: "मित्र AI",
    navKisan: "किसान भाई",
    cardSatTitle: "सैटेलाइट और NDVI मैप",
    cardSatDesc: "साफ सैटेलाइट मैप पर खेत बनाएं और लाइव NDVI फसल स्वास्थ्य व नमी देखें।",
    cardScanTitle: "पौधे का रोग स्कैन",
    cardScanDesc: "पत्ती की फोटो से रोग की पहचान, दवा की मात्रा और जैविक उपचार पाएं।",
    cardMitraTitle: "मित्र AI सहायक",
    cardMitraDesc: "खाद, सिंचाई और कीट नियंत्रण के लिए हिंदी, गुजराती या अंग्रेजी में पूछें।",
    cardKisanTitle: "किसान भाई टूल्स",
    cardKisanDesc: "मंडी भाव, 7 दिन का मौसम, NPK कैलकुटर, किसान खाता और सरकारी योजनाएं।",
    gateTitle: "आगे बढ़ने के लिए Google से साइन इन करें",
    gateSub:
      "सैटेलाइट खेत मैप, लाइव NDVI फसल स्वास्थ्य, रोग जांच, मित्र AI और किसान भाई टूल्स का उपयोग करने के लिए Google साइन इन अनिवार्य है।",
    gateBtn: "Google से साइन इन करें",
    gateLoading: "Google खाता जुड़ रहा है...",
    gateSigningCheck: "आपका Google खाता जांचा जा रहा है...",
  },
  Gujarati: {
    heroKicker: "DhartiPutra.tech · SMD (Shree Momay Development) દ્વારા નિર્મિત",
    heroTitle: "સેટેલાઇટ અને AI થી ખેતીની સરળ માહિતી",
    heroSub:
      "સાદા HD સેટેલાઇટ નકશા પર ખેતર દોરો, લાઇવ NDVI પાક તંદુરસ્તી તપાસો, પાનની ફોટોથી રોગ ઓળખો અને મંડી ભાવ જુઓ.",
    ctaSat: "સેટેલાઇટ નકશો ખોલો",
    ctaScan: "છોડનો ફોટો તપાસો",
    navHome: "હોમ",
    navSat: "સેટેલાઇટ",
    navScan: "રોગ તપાસ",
    navMitra: "મિત્ર AI",
    navKisan: "કિસાન ભાઈ",
    cardSatTitle: "સેટેલાઇટ અને NDVI નકશો",
    cardSatDesc: "સાદા સેટેલાઇટ પર ખેતરની હદ દોરો અને તમારા ખેતરનો લાઇવ NDVI રિપોર્ટ જુઓ.",
    cardScanTitle: "છોડના રોગની તપાસ",
    cardScanDesc: "પાનના ફોટા પરથી રોગ, દવા અને ઓર્ગેનિક ઉપાયની તરત માહિતી મેળવો.",
    cardMitraTitle: "મિત્ર AI સહાયક",
    cardMitraDesc: "ખાતર, પિયત અને જીવાત નિયંત્રણ માટે ગુજરાતી, હિન્દી કે અંગ્રેજીમાં પૂછો.",
    cardKisanTitle: "કિસાન ભાઈ ટૂલ્સ",
    cardKisanDesc: "APMC મંડી ભાવ, 7 દિવસનું હવામાન, ખાતર ગણતરી, ખાતું અને યોજનાઓ.",
    gateTitle: "આગળ વધવા માટે Google થી સાઇન ઇન કરો",
    gateSub:
      "સેટેલાઇટ ખેતર નકશો, લાઇવ NDVI પાક તંદુરસ્તી, રોગ તપાસ, મિત્ર AI અને કિસાન ભાઈ ટૂલ્સ વાપરવા માટે Google સાઇન ઇન ફરજિયાત છે.",
    gateBtn: "Google થી સાઇન ઇન કરો",
    gateLoading: "Google એકાઉન્ટ જોડાઈ રહ્યું છે...",
    gateSigningCheck: "તમારું Google એકાઉન્ટ તપાસાઈ રહ્યું છે...",
  },
};

function isExternalAdminRoute(): boolean {
  if (typeof window === "undefined") return false;
  const path = window.location.pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(window.location.search);
  return path === "/admin" || path === "/admin.html" || params.get("mode") === "admin";
}

export default function App() {
  const isStandaloneAdminUrl = isExternalAdminRoute();

  const [section, setSection] = useState<AppSection>(
    isStandaloneAdminUrl ? "admin" : "overview"
  );
  const [language, setLanguage] = useState<AppLanguage>("English");
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Auth & Profile state
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [signInBusy, setSignInBusy] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  // User-scoped Firestore collections
  const [farms, setFarms] = useState<FarmParcel[]>([]);
  const [scans, setScans] = useState<DiseaseScan[]>([]);
  const [khataEntries, setKhataEntries] = useState<KhataEntry[]>([]);

  // Public active catalog collections
  const [mandiRates, setMandiRates] = useState<MandiRate[]>(DEFAULT_MANDI_SEED);
  const [govSchemes, setGovSchemes] = useState<GovScheme[]>(DEFAULT_SCHEMES_SEED);
  const [advisories, setAdvisories] = useState<AdvisoryBroadcast[]>(
    DEFAULT_ADVISORIES_SEED
  );

  // Update browser tab title cleanly for Admin vs Farmer app
  useEffect(() => {
    document.title =
      section === "admin"
        ? "SMD External Admin Console — DhartiPutra.tech"
        : "DhartiPutra.tech — Satellite Crop Intelligence & Kisan Bhai";
  }, [section]);

  // Auth listener & profile hydration
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const [prof, adminFlag] = await Promise.all([
            ensureUserProfile(user),
            checkIsAdminUser(user),
          ]);
          setUserProfile(prof);
          setIsAdmin(adminFlag);
        } catch (err) {
          console.error("Failed to hydrate profile:", err);
        }
      } else {
        setUserProfile(null);
        setIsAdmin(false);
        setFarms([]);
        setScans([]);
        setKhataEntries([]);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // User-owned & catalog Firestore listeners (only after Google Sign-In)
  const uid = firebaseUser?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) return;

    const unsubMandi = onSnapshot(
      query(collection(db, "mandi_rates"), where("isActive", "==", true), limit(50)),
      (snap) => {
        if (!snap.empty) {
          setMandiRates(snap.docs.map((d) => ({ id: d.id, ...d.data() } as MandiRate)));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "mandi_rates")
    );

    const unsubSchemes = onSnapshot(
      query(collection(db, "gov_schemes"), where("isActive", "==", true), limit(30)),
      (snap) => {
        if (!snap.empty) {
          setGovSchemes(snap.docs.map((d) => ({ id: d.id, ...d.data() } as GovScheme)));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "gov_schemes")
    );

    const unsubAdvisories = onSnapshot(
      query(collection(db, "advisories"), where("isActive", "==", true), limit(20)),
      (snap) => {
        if (!snap.empty) {
          setAdvisories(
            snap.docs.map((d) => ({ id: d.id, ...d.data() } as AdvisoryBroadcast))
          );
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "advisories")
    );

    return () => {
      unsubMandi();
      unsubSchemes();
      unsubAdvisories();
    };
  }, [authReady, uid]);

  useEffect(() => {
    if (!authReady || !uid) return;

    const unsubFarms = onSnapshot(
      query(collection(db, "farms"), where("ownerId", "==", uid), limit(40)),
      (snap) => {
        setFarms(snap.docs.map((d) => ({ id: d.id, ...d.data() } as FarmParcel)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "farms")
    );

    const unsubScans = onSnapshot(
      query(collection(db, "disease_scans"), where("ownerId", "==", uid), limit(40)),
      (snap) => {
        setScans(snap.docs.map((d) => ({ id: d.id, ...d.data() } as DiseaseScan)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "disease_scans")
    );

    const unsubKhata = onSnapshot(
      query(collection(db, "khata_entries"), where("ownerId", "==", uid), limit(60)),
      (snap) => {
        setKhataEntries(snap.docs.map((d) => ({ id: d.id, ...d.data() } as KhataEntry)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, "khata_entries")
    );

    return () => {
      unsubFarms();
      unsubScans();
      unsubKhata();
    };
  }, [authReady, uid]);

  const copy = UI_COPY[language];

  const handleCompulsoryGoogleSignIn = async () => {
    setSignInBusy(true);
    setSignInError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setSignInError(
        err instanceof Error
          ? err.message
          : "Google Sign-In failed or popup was closed. Please try again."
      );
    } finally {
      setSignInBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8F6] px-4">
        <div className="bg-white border border-[#DCE3DD] rounded-xl px-8 py-6 text-center space-y-2">
          <div className="text-lg font-bold text-[#111914] font-display">
            DhartiPutra.tech
          </div>
          <p className="text-xs text-[#4A594E]">{copy.gateSigningCheck}</p>
        </div>
      </div>
    );
  }

  // Completely Separate External Admin Panel View (/admin)
  if (section === "admin") {
    return (
      <ExternalAdminPanel
        userEmail={firebaseUser?.email || null}
        userUid={uid}
        isAdmin={isAdmin}
        isStandaloneWindow={isStandaloneAdminUrl}
        onExitAdminMode={() => {
          window.history.replaceState({}, "", "/");
          setSection("overview");
        }}
      />
    );
  }

  // Compulsory Google Sign-In Gate for Farmer App
  if (!firebaseUser) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F6F8F6] text-[#111914]">
        <header className="bg-white border-b border-[#DCE3DD]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <span className="text-lg font-bold tracking-tight text-[#111914] font-display">
              DhartiPutra.tech
            </span>
            <div className="inline-flex items-center gap-1 p-1 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg">
              {(["English", "Hindi", "Gujarati"] as AppLanguage[]).map((lang) => (
                <button
                  key={lang}
                  onClick={() => setLanguage(lang)}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                    language === lang
                      ? "bg-[#14532D] text-white"
                      : "text-[#4A594E] hover:text-[#111914]"
                  }`}
                >
                  {lang === "Hindi" ? "हिन्दी" : lang === "Gujarati" ? "ગુજરાતી" : "English"}
                </button>
              ))}
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
          <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-6 bg-white border border-[#DCE3DD] rounded-xl p-7 sm:p-9 flex flex-col justify-between space-y-6">
              <div className="space-y-4">
                <p className="text-xs font-medium text-[#14532D]">
                  {copy.heroKicker}
                </p>
                <h1 className="text-2xl sm:text-3xl font-semibold text-[#111914] tracking-tight leading-tight [text-wrap:balance]">
                  {copy.gateTitle}
                </h1>
                <p className="text-sm text-[#4A594E] leading-relaxed">
                  {copy.gateSub}
                </p>
              </div>

              <div className="space-y-3">
                {signInError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                    {signInError}
                  </div>
                )}

                <button
                  onClick={handleCompulsoryGoogleSignIn}
                  disabled={signInBusy}
                  className="w-full py-3 px-5 bg-[#14532D] hover:bg-[#166534] text-white font-medium text-sm rounded-lg transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-3"
                >
                  <span className="w-5 h-5 rounded-full bg-white flex items-center justify-center shrink-0">
                    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.23 1.18-3.25 0-6.01-2.2-7-5.16H1.01v3.14C3.05 21.2 7.21 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5 14.01c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.15H1.01C.37 7.43 0 8.88 0 11.65s.37 4.22 1.01 5.5l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.01 6.85l3.99 3.14c.99-2.96 3.75-5.24 7-5.24Z"
                      />
                    </svg>
                  </span>
                  <span>{signInBusy ? copy.gateLoading : copy.gateBtn}</span>
                </button>

                <div className="pt-2 flex items-center justify-between text-xs text-[#4A594E]">
                  <span>Google Account Required</span>
                  <a
                    href="/admin"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#14532D] hover:underline"
                  >
                    Admin Panel <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 rounded-xl overflow-hidden border border-[#DCE3DD] bg-[#EDF1EE] min-h-[280px]">
              <img
                src="/src/assets/images/hero_indian_farmland_1797135339065.jpg"
                alt="Aerial view of irrigated Indian farmland"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F8F6] text-[#111914]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-[#DCE3DD]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            onClick={() => setSection("overview")}
            className="text-lg font-bold tracking-tight text-[#111914] font-display whitespace-nowrap shrink-0 cursor-pointer"
          >
            DhartiPutra.tech
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4A594E]">
            {[
              { id: "overview", label: copy.navHome },
              { id: "satellite", label: copy.navSat },
              { id: "disease", label: copy.navScan },
              { id: "mitra", label: copy.navMitra },
              { id: "kisan", label: copy.navKisan },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setSection(item.id as AppSection)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  section === item.id
                    ? "text-[#14532D] border-[#14532D] font-semibold"
                    : "border-transparent hover:text-[#111914]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              onClick={() => setAuthModalOpen(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {firebaseUser
                ? userProfile?.otpVerified
                  ? userProfile.displayName.split(" ")[0]
                  : "Verify OTP"
                : "Sign In"}
            </button>
          </div>
        </div>

        {/* Clean Mobile Tab Row */}
        <div className="md:hidden border-t border-[#DCE3DD] px-4 py-2 flex items-center gap-2 overflow-x-auto bg-white">
          {[
            { id: "overview", label: copy.navHome },
            { id: "satellite", label: copy.navSat },
            { id: "disease", label: copy.navScan },
            { id: "mitra", label: copy.navMitra },
            { id: "kisan", label: copy.navKisan },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setSection(item.id as AppSection)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                section === item.id
                  ? "bg-[#14532D] text-white"
                  : "text-[#4A594E] bg-[#F6F8F6]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Clean Language & Account Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#DCE3DD] rounded-lg">
            {(["English", "Hindi", "Gujarati"] as AppLanguage[]).map((lang) => (
              <button
                key={lang}
                onClick={() => setLanguage(lang)}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  language === lang
                    ? "bg-[#14532D] text-white"
                    : "text-[#4A594E] hover:text-[#111914]"
                }`}
              >
                {lang === "Hindi" ? "हिन्दी" : lang === "Gujarati" ? "ગુજરાતી" : "English"}
              </button>
            ))}
          </div>

          {firebaseUser && (
            <div className="flex items-center gap-3 text-xs text-[#4A594E]">
              <span>
                {firebaseUser.email} ·{" "}
                {userProfile?.otpVerified ? "OTP Verified" : "OTP Pending"}
              </span>
              <button
                onClick={() => void signOutUser()}
                className="inline-flex items-center gap-1 text-[#111914] hover:text-red-700 cursor-pointer font-medium"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          )}
        </div>

        {/* SIMPLIFIED HOME OVERVIEW */}
        {section === "overview" && (
          <div className="space-y-10">
            {/* Hero Split */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-6 bg-white border border-[#DCE3DD] rounded-xl p-7 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <p className="text-xs font-medium text-[#14532D]">
                    {copy.heroKicker}
                  </p>
                  <h1 className="text-3xl sm:text-4xl font-semibold text-[#111914] tracking-tight leading-[1.15] [text-wrap:balance]">
                    {copy.heroTitle}
                  </h1>
                  <p className="text-base text-[#4A594E] leading-relaxed">
                    {copy.heroSub}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => setSection("satellite")}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Satellite className="w-4 h-4" />
                    {copy.ctaSat}
                  </button>
                  <button
                    onClick={() => setSection("disease")}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#111914] border border-[#DCE3DD] bg-white hover:bg-[#EDF1EE] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    {copy.ctaScan}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6 rounded-xl overflow-hidden border border-[#DCE3DD] bg-[#EDF1EE] min-h-[280px]">
                <img
                  src="/src/assets/images/hero_indian_farmland_1797135339065.jpg"
                  alt="Aerial view of irrigated Indian farmland"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </section>

            {/* 4 Clean Direct Action Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <button
                onClick={() => setSection("satellite")}
                className="text-left bg-white border border-[#DCE3DD] hover:border-[#14532D] rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <Satellite className="w-6 h-6 text-[#14532D]" />
                  <h2 className="text-base font-semibold text-[#111914]">
                    {copy.cardSatTitle}
                  </h2>
                  <p className="text-xs text-[#4A594E] leading-relaxed">
                    {copy.cardSatDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D]">
                  {copy.ctaSat} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                onClick={() => setSection("disease")}
                className="text-left bg-white border border-[#DCE3DD] hover:border-[#14532D] rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <Camera className="w-6 h-6 text-[#14532D]" />
                  <h2 className="text-base font-semibold text-[#111914]">
                    {copy.cardScanTitle}
                  </h2>
                  <p className="text-xs text-[#4A594E] leading-relaxed">
                    {copy.cardScanDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D]">
                  {copy.ctaScan} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                onClick={() => setSection("mitra")}
                className="text-left bg-white border border-[#DCE3DD] hover:border-[#14532D] rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <MessageSquare className="w-6 h-6 text-[#14532D]" />
                  <h2 className="text-base font-semibold text-[#111914]">
                    {copy.cardMitraTitle}
                  </h2>
                  <p className="text-xs text-[#4A594E] leading-relaxed">
                    {copy.cardMitraDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D]">
                  {copy.navMitra} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                onClick={() => setSection("kisan")}
                className="text-left bg-white border border-[#DCE3DD] hover:border-[#14532D] rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <Store className="w-6 h-6 text-[#14532D]" />
                  <h2 className="text-base font-semibold text-[#111914]">
                    {copy.cardKisanTitle}
                  </h2>
                  <p className="text-xs text-[#4A594E] leading-relaxed">
                    {copy.cardKisanDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D]">
                  {copy.navKisan} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            </section>

            {/* Free Satellite View Providers */}
            <section className="bg-white border border-[#DCE3DD] rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-[#111914]">
                    Free Satellite View Providers
                  </h2>
                  <p className="text-xs text-[#4A594E]">
                    Direct access to free global &amp; Indian satellite portals.
                  </p>
                </div>
                <button
                  onClick={() => setSection("satellite")}
                  className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                >
                  Open Interactive Map →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {FREE_SATELLITE_PROVIDERS.map((p) => (
                  <a
                    key={p.id}
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-3.5 border border-[#DCE3DD] rounded-lg hover:border-[#14532D] hover:bg-[#F6F8F6] transition-colors flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-xs text-[#4A594E]">{p.tier}</div>
                      <div className="text-sm font-semibold text-[#111914]">{p.name}</div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-[#14532D] shrink-0" />
                  </a>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* SATELLITE ANALYZER VIEW */}
        {section === "satellite" && (
          <SatelliteAnalyzer
            uid={uid}
            farms={farms}
            language={language}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}

        {/* PLANT DISEASE VIEW */}
        {section === "disease" && (
          <PlantDiseaseScanner
            uid={uid}
            farmerName={userProfile?.displayName || firebaseUser?.displayName || "Farmer"}
            scans={scans}
            language={language}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}

        {/* MITRA AI ASSISTANT VIEW */}
        {section === "mitra" && (
          <MitraAssistant farms={farms} language={language} />
        )}

        {/* KISAN BHAI SUITE VIEW */}
        {section === "kisan" && (
          <KisanBhaiSuite
            uid={uid}
            mandiRates={mandiRates}
            govSchemes={govSchemes}
            advisories={advisories}
            khataEntries={khataEntries}
            defaultLat={farms[0]?.lat ?? 22.2587}
            defaultLng={farms[0]?.lng ?? 70.7958}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}
      </main>

      {/* Clean Footer with SMD Attribution */}
      <footer className="bg-white border-t border-[#DCE3DD] mt-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#4A594E]">
          <div>
            <span className="font-semibold text-[#111914]">DhartiPutra.tech</span> · Developed by{" "}
            <span className="font-semibold text-[#111914]">
              SMD (Shree Momay Development)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-1 hover:text-[#111914] cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
              Google &amp; OTP Account
            </button>
            <a
              href="/admin"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#14532D] hover:underline"
            >
              External Admin Panel <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </footer>

      <AuthGateModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        userEmail={firebaseUser?.email || null}
        profile={userProfile}
        onProfileUpdated={(updates) => {
          setUserProfile((prev) => (prev ? { ...prev, ...updates } : prev));
        }}
      />
    </div>
  );
}
