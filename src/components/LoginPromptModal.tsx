"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function LoginPromptModal({
  open,
  title = "Log in to order",
  reason = "Sign in so Twiggy enforces your city, diet, allergens, and delivery address on every order.",
  nextPath = "/",
  onClose,
}: {
  open: boolean;
  title?: string;
  reason?: string;
  nextPath?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  async function tryDemo() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "demo@twiggy.app",
          password: "twiggy-demo-2026",
        }),
      });
      if (!res.ok) {
        setError("Demo login failed. Please try again.");
        return;
      }
      onClose();
      if (nextPath && nextPath !== "/") {
        router.push(nextPath);
      } else {
        window.location.reload();
      }
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <h2 style={{ fontSize: 20, fontWeight: 800, margin: 0 }}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="icon-close-btn"
          >
            ×
          </button>
        </div>
        <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 18px" }}>
          {reason}
        </p>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Link
            href={`/login?next=${encodeURIComponent(nextPath)}`}
            className="btn btn-primary"
            style={{ width: "100%" }}
            onClick={onClose}
          >
            Log in
          </Link>
          <Link
            href={`/signup?next=${encodeURIComponent(nextPath)}`}
            className="btn btn-secondary"
            style={{ width: "100%" }}
            onClick={onClose}
          >
            Create a free account
          </Link>
          <button
            type="button"
            disabled={busy}
            className="btn btn-demo"
            style={{ width: "100%" }}
            onClick={() => void tryDemo()}
          >
            {busy ? "Signing in..." : "Try Demo Account (demo@twiggy.app)"}
          </button>
        </div>

        <p style={{ fontSize: 11, color: "var(--ink-muted)", margin: "14px 0 0", textAlign: "center" }}>
          Demo profile: Bengaluru · Veg · Peanut allergy · ₹500 budget
        </p>
      </div>
    </div>
  );
}
