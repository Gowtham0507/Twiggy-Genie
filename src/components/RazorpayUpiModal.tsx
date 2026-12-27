"use client";

import { useEffect, useState } from "react";

export interface MockRazorpayResult {
  payment_id: string;
  order_id: string;
  method: "upi";
  upi_flow: "intent" | "collect";
  vpa: string;
  razorpay_signature: string;
}

const UPI_APPS: Array<{
  id: "google_pay" | "phonepe" | "paytm" | "bhim";
  label: string;
  color: string;
  short: string;
}> = [
  { id: "google_pay", label: "Google Pay", color: "#1a73e8", short: "G" },
  { id: "phonepe", label: "PhonePe", color: "#5f259f", short: "Pe" },
  { id: "paytm", label: "Paytm", color: "#00baf2", short: "Pt" },
  { id: "bhim", label: "BHIM UPI", color: "#f97316", short: "B" },
];

export function RazorpayUpiModal({
  open,
  amount,
  restaurantName,
  onSuccess,
  onClose,
}: {
  open: boolean;
  amount: number;
  restaurantName?: string;
  onSuccess: (payment: MockRazorpayResult) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"intent" | "collect">("intent");
  const [selectedApp, setSelectedApp] = useState<"google_pay" | "phonepe" | "paytm" | "bhim">("google_pay");
  const [vpa, setVpa] = useState("aarav@okicici");
  const [vpaStatus, setVpaStatus] = useState<{ valid: boolean; name: string | null } | null>(null);
  const [rzpOrderId, setRzpOrderId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "creating" | "processing" | "captured">("idle");
  const [captured, setCaptured] = useState<MockRazorpayResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setCaptured(null);
    setVpaStatus(null);
    setPhase("creating");

    fetch("/api/payments/razorpay/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipt: `twiggy_${Date.now()}` }),
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.message ?? "Could not initialize UPI checkout.");
        setRzpOrderId(d.id);
        setPhase("idle");
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Payment init failed.");
        setPhase("idle");
      });
  }, [open, amount]);

  if (!open) return null;

  async function validateVpa() {
    setError("");
    const res = await fetch("/api/payments/razorpay/validate-vpa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vpa }),
    });
    const d = await res.json();
    if (res.ok) {
      setVpaStatus({ valid: Boolean(d.success), name: d.customer_name });
      if (!d.success) setError("Invalid UPI ID format. Try name@okicici.");
    }
  }

  async function payNow() {
    if (!rzpOrderId) return;
    setError("");
    setPhase("processing");

    try {
      await new Promise((r) => setTimeout(r, 950));
      const res = await fetch("/api/payments/razorpay/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          razorpay_order_id: rzpOrderId,
          method: "upi",
          upi_flow: tab,
          vpa: tab === "collect" ? vpa : undefined,
          upi_app: tab === "intent" ? selectedApp : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPhase("idle");
        setError(data.message ?? "Simulated UPI payment failed.");
        return;
      }

      const result: MockRazorpayResult = {
        payment_id: data.payment_id,
        order_id: data.order_id,
        method: "upi",
        upi_flow: tab,
        vpa: data.upi?.vpa ?? `${selectedApp}@twiggy`,
        razorpay_signature: data.razorpay_signature,
      };
      setCaptured(result);
      setPhase("captured");
      setTimeout(() => onSuccess(result), 1450);
    } catch {
      setPhase("idle");
      setError("Network error while simulating UPI payment.");
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Simulated Razorpay UPI Checkout"
      onClick={(e) => {
        if (e.target === e.currentTarget && phase !== "processing") onClose();
      }}
    >
      <div className="rzp-modal">
        {/* Razorpay header bar */}
        <div className="rzp-header">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="rzp-logo-mark" aria-hidden="true">
                R
              </span>
              <span style={{ fontWeight: 700, fontSize: 15 }}>Twiggy Genie</span>
              <span className="rzp-test-pill">TEST MODE</span>
            </div>
            <div style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }}>
              {restaurantName ? `Paying ${restaurantName}` : "Food Order"} · Razorpay UPI (Simulated)
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>₹{amount}</div>
            <button
              type="button"
              onClick={onClose}
              disabled={phase === "processing"}
              aria-label="Close payment window"
              style={{
                background: "transparent",
                border: "none",
                color: "#fff",
                fontSize: 18,
                cursor: "pointer",
                padding: "2px 6px",
              }}
            >
              ×
            </button>
          </div>
        </div>

        <div style={{ padding: 20 }}>
          {phase === "creating" && (
            <div style={{ textAlign: "center", padding: "28px 0", color: "var(--ink-secondary)", fontSize: 14 }}>
              Initializing secure Razorpay UPI session...
            </div>
          )}

          {phase === "processing" && (
            <div style={{ textAlign: "center", padding: "24px 0" }}>
              <div className="rzp-coin-stage" aria-hidden="true">
                <div className="rzp-coin rzp-coin-spin">
                  <span className="rzp-coin-face">₹</span>
                </div>
              </div>
              <div style={{ fontWeight: 700, fontSize: 15, marginTop: 14 }}>
                Processing Razorpay UPI payment...
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 4 }}>
                Order {rzpOrderId} · {tab === "intent" ? selectedApp.replace("_", " ") : vpa}
              </div>
            </div>
          )}

          {phase === "captured" && captured && (
            <div style={{ textAlign: "center", padding: "20px 0" }}>
              <div className="rzp-coin-stage" aria-hidden="true">
                <span className="rzp-spark rzp-spark-1" />
                <span className="rzp-spark rzp-spark-2" />
                <span className="rzp-spark rzp-spark-3" />
                <span className="rzp-spark rzp-spark-4" />
                <span className="rzp-spark rzp-spark-5" />
                <span className="rzp-spark rzp-spark-6" />
                <div className="rzp-coin rzp-coin-success">
                  <span className="rzp-coin-face">✓</span>
                </div>
              </div>
              <div style={{ fontWeight: 800, fontSize: 18, color: "var(--veg)", marginTop: 12 }}>
                ₹{amount} Paid via UPI (Mock)
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 6, fontFamily: "monospace" }}>
                {captured.payment_id}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginTop: 4 }}>
                Verified! Placing your Twiggy order now...
              </div>
            </div>
          )}

          {phase === "idle" && (
            <>
              <div className="rzp-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "intent"}
                  className={`rzp-tab ${tab === "intent" ? "rzp-tab-active" : ""}`}
                  onClick={() => {
                    setTab("intent");
                    setError("");
                  }}
                >
                  UPI Apps (Intent)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "collect"}
                  className={`rzp-tab ${tab === "collect" ? "rzp-tab-active" : ""}`}
                  onClick={() => {
                    setTab("collect");
                    setError("");
                  }}
                >
                  Enter UPI ID (VPA)
                </button>
              </div>

              {error && (
                <div className="alert alert-error" role="alert" style={{ fontSize: 13 }}>
                  {error}
                </div>
              )}

              {tab === "intent" ? (
                <div className="rzp-apps-grid">
                  {UPI_APPS.map((app) => {
                    const active = selectedApp === app.id;
                    return (
                      <button
                        key={app.id}
                        type="button"
                        aria-pressed={active}
                        className={`rzp-app-tile ${active ? "rzp-app-tile-active" : ""}`}
                        onClick={() => setSelectedApp(app.id)}
                      >
                        <span className="rzp-app-icon" style={{ background: app.color }}>
                          {app.short}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{app.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ marginTop: 12 }}>
                  <label htmlFor="rzp-vpa" className="label">
                    UPI ID / VPA
                  </label>
                  <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                    <input
                      id="rzp-vpa"
                      className="input"
                      value={vpa}
                      onChange={(e) => {
                        setVpa(e.target.value);
                        setVpaStatus(null);
                      }}
                      placeholder="name@okicici"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void validateVpa()}
                    >
                      Verify
                    </button>
                  </div>
                  {vpaStatus?.valid && (
                    <div style={{ fontSize: 12, color: "var(--veg)", marginTop: 6, fontWeight: 600 }}>
                      ✓ Verified: {vpaStatus.name}
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 6 }}>
                    Tip: use <code>fail@okaxis</code> to test simulated bank decline.
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={!rzpOrderId}
                className="rzp-pay-btn"
                onClick={() => void payNow()}
              >
                Pay ₹{amount} via UPI (Simulated)
              </button>

              <div className="rzp-footer">
                <span>Secured by mock Razorpay Payments API · No real charge</span>
                {rzpOrderId && <code>{rzpOrderId}</code>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
