"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";

interface OrderSummary {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_minutes: number;
  placed_at: string;
}

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/orders?limit=25");
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        setOrders(data.orders ?? []);
      } catch {
        setError("Failed to load orders.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  return (
    <>
      <Navbar />
      <main className="container" style={{ maxWidth: 820 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0 }}>Your Orders</h1>
          <Link href="/chat" className="btn btn-primary btn-sm">
            New order
          </Link>
        </div>

        {loading && <p style={{ color: "var(--ink-muted)" }}>Loading orders...</p>}
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {!loading && orders.length === 0 && (
          <div className="card card-pad" style={{ textAlign: "center" }}>
            <p style={{ color: "var(--ink-secondary)", margin: "0 0 12px" }}>
              You haven&apos;t placed any orders yet.
            </p>
            <Link href="/chat" className="btn btn-primary">
              Order with Genie
            </Link>
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {orders.map((o) => (
            <Link key={o.order_id} href={`/orders/${o.order_id}`} className="card card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{o.restaurant_name}</div>
                <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                  {new Date(o.placed_at).toLocaleString()} · <code>{o.order_id}</code>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span className={`badge ${o.status === "CANCELLED" ? "badge-danger" : "badge-veg"}`}>
                  {o.status}
                </span>
                <strong style={{ fontSize: 15 }}>₹{o.total}</strong>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </>
  );
}
