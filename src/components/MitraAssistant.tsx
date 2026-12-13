import React, { useState } from "react";
import { MessageSquare, Send, Trash2 } from "lucide-react";
import type { AppLanguage, FarmParcel } from "../types";

interface MitraAssistantProps {
  farms: FarmParcel[];
  language: AppLanguage;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

const SUGGESTED_QUESTIONS = [
  "What is the best basal fertilizer schedule for Bt Cotton per acre?",
  "How do I prevent root rot in Groundnut after heavy rain?",
  "When should I irrigate Wheat at the CRI (Crown Root Initiation) stage?",
  "Which organic neem & Trichoderma mix works for sucking pests?",
];

export const MitraAssistant: React.FC<MitraAssistantProps> = ({
  farms,
  language,
}) => {
  const [selectedFarmId, setSelectedFarmId] = useState<string>(farms[0]?.id || "");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Namaste! I am Mitra, your DhartiPutra.tech agricultural assistant. Ask me about crop nutrition, pest control, irrigation schedules, soil preparation, or Mandi selling strategy.",
    },
  ]);

  const activeFarm = farms.find((f) => f.id === selectedFarmId) || null;

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text: trimmed,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput("");
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/mitra/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          history: nextMessages.slice(-8),
          farmContext: activeFarm
            ? {
                name: activeFarm.name,
                cropType: activeFarm.cropType,
                areaAcres: activeFarm.areaAcres,
                soilType: activeFarm.soilType,
                irrigationType: activeFarm.irrigationType,
                lastNdvi: activeFarm.lastNdvi,
                moistureIndex: activeFarm.moistureIndex,
                healthStatus: activeFarm.healthStatus,
              }
            : null,
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Mitra could not respond right now.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: data.reply,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach Mitra AI assistant.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#DCE3DD] pb-5">
        <div className="flex items-center gap-4">
          <img
            src="/src/assets/images/mitra_agronomist_avatar_1797135337833.jpg"
            alt="Mitra Agronomist Assistant"
            referrerPolicy="no-referrer"
            className="w-14 h-14 rounded-xl object-cover border border-[#DCE3DD] shrink-0"
          />
          <div>
            <p className="text-xs font-medium text-[#4A594E]">
              24/7 Agronomist Guidance · {language} Mode
            </p>
            <h2 className="text-2xl md:text-3xl font-semibold text-[#111914] mt-0.5">
              Mitra AI Assistant
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {farms.length > 0 && (
            <select
              value={selectedFarmId}
              onChange={(e) => setSelectedFarmId(e.target.value)}
              className="px-3 py-2 text-xs font-medium border border-[#DCE3DD] bg-white rounded-lg focus:outline-none focus:border-[#14532D]"
              aria-label="Select farm context"
            >
              <option value="">General Agronomy (No Parcel)</option>
              {farms.map((f) => (
                <option key={f.id} value={f.id}>
                  Context: {f.name} ({f.cropType})
                </option>
              ))}
            </select>
          )}

          <button
            onClick={() =>
              setMessages([
                {
                  id: "welcome",
                  role: "assistant",
                  text: "Namaste! I am Mitra, your DhartiPutra.tech agricultural assistant. How can I help with your crop today?",
                },
              ])
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#DCE3DD] bg-white hover:bg-[#EDF1EE] rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Chat
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Suggested Topics Sidebar */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-[#DCE3DD] rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#111914]">Quick Farmer Questions</h3>
            <div className="space-y-2">
              {SUGGESTED_QUESTIONS.map((q, idx) => (
                <button
                  key={idx}
                  onClick={() => void sendPrompt(q)}
                  className="w-full text-left p-3 text-xs text-[#111914] bg-[#F6F8F6] hover:bg-[#EDF1EE] border border-[#DCE3DD] rounded-lg transition-colors cursor-pointer leading-relaxed"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {activeFarm && (
            <div className="bg-white border border-[#DCE3DD] rounded-xl p-5 space-y-2 text-xs">
              <div className="font-semibold text-[#111914]">Active Parcel Grounding</div>
              <div className="text-[#4A594E]">
                {activeFarm.name} · {activeFarm.cropType} · {activeFarm.areaAcres} acres
              </div>
              <div className="font-mono text-[#111914]">
                NDVI {activeFarm.lastNdvi.toFixed(2)} · Moisture {activeFarm.moistureIndex}%
              </div>
            </div>
          )}
        </div>

        {/* Chat Thread */}
        <div className="lg:col-span-8 bg-white border border-[#DCE3DD] rounded-xl flex flex-col h-[540px]">
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.role === "user"
                      ? "bg-[#14532D] text-white"
                      : "bg-[#F6F8F6] border border-[#DCE3DD] text-[#111914]"
                  }`}
                >
                  {m.role === "assistant" && (
                    <div className="text-xs font-semibold text-[#14532D] mb-1 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Mitra</span>
                    </div>
                  )}
                  {m.text}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="bg-[#F6F8F6] border border-[#DCE3DD] text-[#4A594E] rounded-xl px-4 py-3 text-sm">
                  Mitra is preparing agronomy guidance...
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendPrompt(input);
            }}
            className="p-4 border-t border-[#DCE3DD] flex gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Ask Mitra in ${language} about crops, pests, fertilizer, or weather...`}
              className="flex-1 px-4 py-2.5 text-sm border border-[#DCE3DD] rounded-lg focus:outline-none focus:border-[#14532D]"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#166534] rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              Ask
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
