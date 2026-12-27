"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LiveOrderMap } from "@/components/LiveOrderMap";
import { Navbar } from "@/components/Navbar";

interface OrderDetail {
  order_id: string;
  restaurant_name: string;
  restaurant_cuisine?: string;
  restaurant_lat?: number;
  restaurant_lng?: number;
  user_lat?: number;
  user_lng?: number;
  status: string;
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: string;
  cancelled_at: string | null;
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  events: Array<{
    status: string;
    message: string;
    occurred_at: string;
  }>;
}

const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);

  // Client-side visual simulation override (does NOT mutate server DB invariants)
  const [demoStageIdx, setDemoStageIdx] = useState<number | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);

  useEffect(() => {
    const id = params?.id;
    if (!id) return;

    const es = new EventSource(`/api/orders/${id}/stream`);
    es.addEventListener("status", (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as OrderDetail;
        setOrder(data);
        if (data.status === "DELIVERED" || data.status === "CANCELLED") {
          es.close();
        }
      } catch {
        // ignore
      }
    });

    es.onerror = async () => {
      const check = await fetch(`/api/orders/${id}`);
      if (check.status === 401) {
        es.close();
        router.push("/login");
      } else if (check.status === 404) {
        es.close();
        setError("Order not found.");
      }
    };

    return () => {
      es.close();
    };
  }, [params?.id, router]);

  useEffect(() => {
    if (!autoPlay || !order || order.status === "CANCELLED") return;
    const baseIdx = demoStageIdx ?? Math.max(0, STAGES.indexOf(order.status));
    if (baseIdx >= STAGES.length - 1) {
      setAutoPlay(false);
      return;
    }
    const t = setTimeout(() => {
      setDemoStageIdx(Math.min(STAGES.length - 1, baseIdx + 1));
    }, 1800);
    return () => clearTimeout(t);
  }, [autoPlay, demoStageIdx, order]);

  async function handleCancel() {
    if (!order) return;
    setCancelling(true);
    setError("");
    try {
      const res = await fetch(`/api/orders/${order.order_id}/cancel`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Cannot cancel order.");
        return;
      }
      setDemoStageIdx(null);
      setAutoPlay(false);
      setOrder((prev) =>
        prev ? { ...prev, status: "CANCELLED", cancelled_at: data.cancelled_at } : prev,
      );
    } finally {
      setCancelling(false);
    }
  }

  const displayedStatus =
    order && demoStageIdx !== null && order.status !== "CANCELLED"
      ? (STAGES[demoStageIdx] ?? order.status)
      : (order?.status ?? "PLACED");
  const currentIdx = STAGES.indexOf(displayedStatus);

  return (
    <>
      <Navbar />
      <main className="container" style={{ maxWidth: 920 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
          <Link href="/orders" style={{ fontSize: 14, color: "var(--ink-secondary)" }}>
            ← Back to orders
          </Link>
          {order && order.status !== "CANCELLED" && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const base = demoStageIdx ?? Math.max(0, STAGES.indexOf(order.status));
                  setDemoStageIdx(Math.min(STAGES.length - 1, base + 1));
                }}
                disabled={currentIdx >= STAGES.length - 1}
              >
                Simulate next stage →
              </button>
              <button
                type="button"
                className="btn btn-demo btn-sm"
                onClick={() => {
                  if (autoPlay) {
                    setAutoPlay(false);
                  } else {
                    if (currentIdx >= STAGES.length - 1) setDemoStageIdx(0);
                    setAutoPlay(true);
                  }
                }}
              >
                {autoPlay ? "Pause simulation" : "Play live simulation"}
              </button>
              {demoStageIdx !== null && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setAutoPlay(false);
                    setDemoStageIdx(null);
                  }}
                >
                  Sync to live SSE ({order.status})
                </button>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {!order && !error && <p style={{ color: "var(--ink-muted)" }}>Loading live order status...</p>}

        {order && (
          <>
            <LiveOrderMap
              restaurantName={order.restaurant_name}
              restaurantLat={order.restaurant_lat}
              restaurantLng={order.restaurant_lng}
              userLat={order.user_lat}
              userLng={order.user_lng}
              address={order.address}
              status={displayedStatus}
              etaMinutes={order.eta_minutes}
            />

            {demoStageIdx !== null && (
              <div className="alert alert-warn" style={{ fontSize: 13 }}>
                Visual demo preview active (showing <strong>{displayedStatus}</strong>). Real server
                order status over SSE is <strong>{order.status}</strong>.
              </div>
            )}

            <div className="grid-2" style={{ alignItems: "start" }}>
              <section className="card card-pad">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                  <h1 style={{ fontSize: 20, margin: 0, fontWeight: 800 }}>Order Lifecycle</h1>
                  <span className={`badge ${displayedStatus === "CANCELLED" ? "badge-danger" : "badge-veg"}`}>
                    {displayedStatus}
                  </span>
                </div>

                {order.status === "CANCELLED" ? (
                  <div className="alert alert-error" style={{ marginBottom: 0 }}>
                    Order was cancelled
                    {order.cancelled_at ? ` at ${new Date(order.cancelled_at).toLocaleTimeString()}` : ""}.
                  </div>
                ) : (
                  <div className="timeline">
                    {STAGES.map((stage, idx) => {
                      const done = currentIdx > idx;
                      const current = currentIdx === idx;
                      const ev = order.events.find((e) => e.status === stage);
                      return (
                        <div key={stage} className="timeline-step">
                          <span
                            className={`timeline-dot ${
                              done ? "timeline-dot-done" : current ? "timeline-dot-current" : ""
                            }`}
                          />
                          <div>
                            <div style={{ fontWeight: current || done ? 700 : 500, fontSize: 14 }}>
                              {stage.replaceAll("_", " ")}
                            </div>
                            {ev && (
                              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                                {new Date(ev.occurred_at).toLocaleTimeString()}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {(order.status === "PLACED" || order.status === "ACCEPTED") && (
                  <button
                    type="button"
                    disabled={cancelling}
                    className="btn btn-danger"
                    style={{ width: "100%", marginTop: 12 }}
                    onClick={() => void handleCancel()}
                  >
                    {cancelling ? "Cancelling..." : "Cancel order"}
                  </button>
                )}
              </section>

              <section className="card card-pad">
                <h2 style={{ fontSize: 18, margin: "0 0 4px" }}>{order.restaurant_name}</h2>
                <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 14px" }}>
                  {order.restaurant_cuisine ? `${order.restaurant_cuisine} · ` : ""}
                  ETA {order.eta_minutes} min · {order.address}
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
                  {order.items.map((it) => (
                    <div key={it.dish_id} style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
                      <span>
                        {it.name} × {it.quantity}
                      </span>
                      <strong>₹{it.line_total}</strong>
                    </div>
                  ))}
                </div>

                <div
                  style={{
                    borderTop: "1px solid var(--border)",
                    paddingTop: 12,
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 16,
                    fontWeight: 800,
                  }}
                >
                  <span>Total</span>
                  <span>₹{order.total}</span>
                </div>
                <div style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 10 }}>
                  Order ID: <code>{order.order_id}</code> · Live SSE stream connected
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </>
  );
}
