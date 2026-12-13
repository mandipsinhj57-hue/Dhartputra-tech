import React, { useEffect, useState } from "react";
import { CheckCircle2, Lock, Phone, ShieldCheck, X } from "lucide-react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import {
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
} from "../lib/firebase";
import type { UserProfile } from "../types";

interface AuthGateModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail: string | null;
  profile: UserProfile | null;
  onProfileUpdated: (updated: Partial<UserProfile>) => void;
}

export const AuthGateModal: React.FC<AuthGateModalProps> = ({
  isOpen,
  onClose,
  userEmail,
  profile,
  onProfileUpdated,
}) => {
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // OTP Verification state
  const [phone, setPhone] = useState(profile?.phone || "+91 ");
  const [village, setVillage] = useState(profile?.village || "");
  const [district, setDistrict] = useState(profile?.district || "");
  const [stateName, setStateName] = useState(profile?.state || "Gujarat");
  const [primaryCrop, setPrimaryCrop] = useState(profile?.primaryCrop || "Cotton");
  const [landAcres, setLandAcres] = useState(String(profile?.landAcres ?? 4.5));

  const [otpRequested, setOtpRequested] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpMessage, setOtpMessage] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setPhone(profile.phone || "+91 ");
      setVillage(profile.village || "");
      setDistrict(profile.district || "");
      setStateName(profile.state || "Gujarat");
      setPrimaryCrop(profile.primaryCrop || "Cotton");
      setLandAcres(String(profile.landAcres ?? 4.5));
    }
  }, [profile]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : "Google Sign-In failed. Please try again."
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    setOtpLoading(true);
    setAuthError(null);
    setOtpMessage(null);
    try {
      const res = await fetch("/api/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not send OTP.");
      }
      setOtpRequested(true);
      setPreviewOtp(data.verificationPreviewCode || null);
      setOtpMessage("6-digit verification code generated. Enter it below to verify your mobile.");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to send OTP.");
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyAndSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    setOtpLoading(true);
    setAuthError(null);
    setOtpMessage(null);

    try {
      let isOtpNowVerified = profile.otpVerified;
      if (otpRequested && otpInput.trim()) {
        const res = await fetch("/api/otp/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ phone, code: otpInput.trim() }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "OTP verification failed.");
        }
        isOtpNowVerified = true;
      }

      const updates: Partial<UserProfile> = {
        displayName: profile.displayName,
        phone: phone.trim().slice(0, 24),
        village: village.trim().slice(0, 100),
        district: district.trim().slice(0, 100),
        state: stateName.trim().slice(0, 80),
        primaryCrop: primaryCrop.trim().slice(0, 60),
        landAcres: Math.max(0, Number(landAcres) || 0),
        otpVerified: isOtpNowVerified,
      };

      const path = `users/${profile.uid}`;
      try {
        await updateDoc(doc(db, "users", profile.uid), {
          ...updates,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }

      onProfileUpdated(updates);
      setOtpMessage("Farmer profile and verification status saved.");
      setOtpRequested(false);
      setPreviewOtp(null);
      setOtpInput("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setOtpLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="bg-white border border-[#DCE3DD] rounded-xl max-w-lg w-full overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#DCE3DD]">
          <div>
            <h2 id="auth-modal-title" className="text-lg font-semibold text-[#111914]">
              {userEmail ? "Farmer Account & OTP Verification" : "Sign In to DhartiPutra.tech"}
            </h2>
            <p className="text-xs text-[#4A594E] mt-0.5">
              Google Sign-In · Mobile OTP Verification · SMD Agritech Account
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#4A594E] hover:text-[#111914] rounded-lg hover:bg-[#EDF1EE] transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {authError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
              {authError}
            </div>
          )}

          {otpMessage && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">
              {otpMessage}
            </div>
          )}

          {!userEmail ? (
            <div className="space-y-4">
              <div className="p-4 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#111914]">
                  <ShieldCheck className="w-4 h-4 text-[#14532D]" />
                  <span>Step 1: Sign in with Google</span>
                </div>
                <p className="text-sm text-[#4A594E]">
                  Connect your Google account to save satellite farm parcels, plant disease reports, and Kisan Khata records, then complete mobile OTP verification.
                </p>
              </div>

              <button
                onClick={handleGoogleSignIn}
                disabled={authLoading}
                className="w-full py-2.5 px-4 bg-[#14532D] hover:bg-[#166534] text-white font-medium text-sm rounded-lg transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                {authLoading ? "Connecting Google Account..." : "Continue with Google Sign-In"}
              </button>
            </div>
          ) : (
            <form onSubmit={handleVerifyAndSaveProfile} className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg text-sm">
                <div>
                  <div className="font-medium text-[#111914]">{profile?.displayName || userEmail}</div>
                  <div className="text-xs text-[#4A594E]">
                    {userEmail} · Role: {profile?.role === "admin" ? "Admin" : "Farmer"}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <CheckCircle2
                    className={`w-4 h-4 ${
                      profile?.otpVerified ? "text-emerald-700" : "text-amber-600"
                    }`}
                  />
                  <span className={profile?.otpVerified ? "text-emerald-800" : "text-amber-800"}>
                    {profile?.otpVerified ? "OTP Verified" : "OTP Pending"}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#4A594E]">
                  Mobile Number (OTP Verification)
                </label>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 9876543210"
                    className="flex-1 px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D] font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleRequestOtp}
                    disabled={otpLoading}
                    className="px-3.5 py-2 text-xs font-medium bg-[#EDF1EE] hover:bg-[#DCE3DD] text-[#111914] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    {otpRequested ? "Resend OTP" : "Send OTP"}
                  </button>
                </div>

                {otpRequested && (
                  <div className="p-3 bg-[#F6F8F6] border border-[#DCE3DD] rounded-lg space-y-2">
                    {previewOtp && (
                      <p className="text-xs text-[#4A594E]">
                        In-app verification code (for instant testing without SMS gateway):{" "}
                        <span className="font-mono font-semibold text-[#111914]">{previewOtp}</span>
                      </p>
                    )}
                    <input
                      type="text"
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="Enter 6-digit OTP"
                      className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg bg-white font-mono tracking-widest focus:outline-none focus:border-[#14532D]"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">Village</label>
                  <input
                    type="text"
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    placeholder="e.g. Gondal"
                    className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">District</label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="e.g. Rajkot"
                    className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">State</label>
                  <input
                    type="text"
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A594E] mb-1">Primary Crop &amp; Acres</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={primaryCrop}
                      onChange={(e) => setPrimaryCrop(e.target.value)}
                      className="w-2/3 px-3 py-2 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
                    />
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={landAcres}
                      onChange={(e) => setLandAcres(e.target.value)}
                      className="w-1/3 px-2.5 py-2 text-sm border border-[#DCE3DD] rounded-lg font-mono focus:outline-none focus:border-[#14532D]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-[#4A594E] hover:text-[#111914] cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={otpLoading}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                >
                  {otpLoading ? "Saving..." : otpRequested ? "Verify OTP & Save" : "Save Profile"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
