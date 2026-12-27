"use client";

import { useEffect, useRef, useState } from "react";

interface SpeechRecResult {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecResult) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecCtor = new () => SpeechRecInstance;

export function speakText(text: string, muted: boolean) {
  if (muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/\*\*/g, "").replace(/[#`]/g, "").slice(0, 600);
    const utt = new SpeechSynthesisUtterance(cleaned);
    utt.lang = "en-IN";
    utt.rate = 1.02;
    window.speechSynthesis.speak(utt);
  } catch {
    // ignore speech synthesis errors on restricted browsers
  }
}

export function VoiceControls({
  disabled,
  muted,
  onToggleMute,
  onTranscript,
}: {
  disabled: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onTranscript: (text: string) => void;
}) {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  const recRef = useRef<SpeechRecInstance | null>(null);

  useEffect(() => {
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    if (!w.SpeechRecognition && !w.webkitSpeechRecognition) {
      setSupported(false);
    }
    return () => {
      recRef.current?.stop();
    };
  }, []);

  function toggleMic() {
    setNote("");
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setSupported(false);
      setNote("Voice input is not supported in this browser. Use Chrome or Edge.");
      return;
    }

    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }

    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        // Flows through the exact same sendMessage & server confirmation gate!
        onTranscript(transcript);
      }
    };
    rec.onerror = (ev) => {
      setNote(ev.error === "not-allowed" ? "Microphone permission denied." : `Voice error: ${ev.error}`);
      setListening(false);
    };
    rec.onend = () => {
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <button
        type="button"
        disabled={disabled || !supported}
        onClick={toggleMic}
        aria-label={listening ? "Stop voice input" : "Start voice input"}
        aria-pressed={listening}
        title={supported ? "Speak your order (en-IN)" : "Voice input not supported in this browser"}
        className={`btn btn-sm ${listening ? "btn-danger" : "btn-secondary"}`}
      >
        {listening ? "Stop" : "Mic"}
      </button>
      <button
        type="button"
        onClick={() => {
          if (typeof window !== "undefined" && "speechSynthesis" in window && !muted) {
            window.speechSynthesis.cancel();
          }
          onToggleMute();
        }}
        aria-label={muted ? "Unmute spoken replies" : "Mute spoken replies"}
        aria-pressed={muted}
        className="btn btn-secondary btn-sm"
      >
        {muted ? "Unmute" : "Mute"}
      </button>
      {(!supported || note) && (
        <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>
          {note || "Voice input unsupported in this browser"}
        </span>
      )}
    </div>
  );
}
