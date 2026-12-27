"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";

interface OrderDetail {
  order_id: string;
  restaurant_name: string;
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
      setOrder((prev) =>
        prev ? { ...prev, status: "CANCELLED", cancelled_at: data.cancelled_at } : prev,
      );
    } finally {
      setCancelling(false);
    }
  }

  const currentIdx = order ? STAGES.indexOf(order.status) : -1;

  return (
    <>
      <Navbar />
      <main className="container" style={{ maxWidth: 820 }}>
        <div style={{ marginBottom: 16 }}>
          <Link href="/orders" style={{ fontSize: 14, color: "var(--ink-secondary)" }}>
            ← Back to orders
          </Link>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {!order && !error && <p style={{ color: "var(--ink-muted)" }}>Loading live order status...</p>}

        {order && (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <section className="card card-pad">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <h1 style={{ fontSize: 20, margin: 0, fontWeight: 800 }}>Live Tracking</h1>
                <span className={`badge ${order.status === "CANCELLED" ? "badge-danger" : "badge-veg"}`}>
                  {order.status}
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
                Order ID: <code>{order.order_id}</code>
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
