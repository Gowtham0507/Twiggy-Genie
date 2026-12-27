"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { RazorpayUpiModal } from "@/components/RazorpayUpiModal";

interface MenuDish {
  id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  allowed: boolean;
  blocked_reasons: string[];
  warnings?: string[];
}

interface MenuPayload {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
  };
  effective_diet: string;
  excluded_allergens: string[];
  dishes: MenuDish[];
}

interface CartView {
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number; unit_price: number }>;
  total: number;
  restaurant: { id: string; name: string } | null;
  eta_minutes: number | null;
}

export default function RestaurantMenuPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id ?? "";

  const [menu, setMenu] = useState<MenuPayload | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [error, setError] = useState("");
  const [busyDish, setBusyDish] = useState<string | null>(null);
  const [groupUrl, setGroupUrl] = useState<string | null>(null);

  const [upiOpen, setUpiOpen] = useState(false);
  const [hvState, setHvState] = useState<{
    confirmationId: string;
    highValueToken: string;
    total: number;
  } | null>(null);
  const [placing, setPlacing] = useState(false);

  const refreshCart = useCallback(async () => {
    const r = await fetch("/api/cart");
    if (r.ok) setCart(await r.json());
  }, []);

  useEffect(() => {
    if (!id) return;
    Promise.all([fetch(`/api/restaurants/${id}/menu`), fetch("/api/cart")])
      .then(async ([mRes, cRes]) => {
        if (mRes.status === 401) {
          router.push(`/login?next=${encodeURIComponent(`/restaurants/${id}`)}`);
          return;
        }
        const mData = await mRes.json();
        if (!mRes.ok) {
          setError(mData.message ?? "Could not load restaurant menu.");
          return;
        }
        setMenu(mData);
        if (cRes.ok) setCart(await cRes.json());
      })
      .catch(() => setError("Network error loading menu."));
  }, [id, router]);

  function qtyInCart(dishId: string): number {
    return cart?.items.find((i) => i.dish_id === dishId)?.quantity ?? 0;
  }

  async function updateDish(dishId: string, nextQty: number, replaceCart = false, allowOverBudget = false) {
    setError("");
    setBusyDish(dishId);
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dish_id: dishId,
          quantity: nextQty,
          mode: "set",
          replace_cart: replaceCart || undefined,
          allow_over_budget: allowOverBudget || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "DIFFERENT_RESTAURANT") {
          const ok = window.confirm(
            `${data.message}\nReplace your current cart with items from ${menu?.restaurant.name ?? "this restaurant"}?`,
          );
          if (ok) await updateDish(dishId, nextQty, true, allowOverBudget);
          return;
        }
        if (data.code === "OVER_BUDGET") {
          const ok = window.confirm(
            `${data.message}\nDo you explicitly want to exceed your profile budget?`,
          );
          if (ok) await updateDish(dishId, nextQty, replaceCart, true);
          return;
        }
        setError(data.message ?? "Could not update cart.");
        return;
      }
      setCart(data);
    } finally {
      setBusyDish(null);
    }
  }

  async function finalizeOrderAfterUpi() {
    setPlacing(true);
    setError("");
    try {
      const pRes = await fetch("/api/orders/preview", { method: "POST" });
      const pData = await pRes.json();
      if (!pRes.ok) {
        setError(pData.message ?? "Preview failed.");
        return;
      }

      const oRes = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation_id: pData.confirmation_id }),
      });
      const oData = await oRes.json();
      if (!oRes.ok) {
        if (oData.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && oData.high_value_token) {
          setHvState({
            confirmationId: pData.confirmation_id,
            highValueToken: oData.high_value_token,
            total: pData.total,
          });
          return;
        }
        setError(oData.message ?? "Order placement failed.");
        return;
      }

      await refreshCart();
      router.push(`/orders/${oData.order_id}`);
    } finally {
      setPlacing(false);
    }
  }

  async function confirmHighValueOrder() {
    if (!hvState) return;
    setPlacing(true);
    setError("");
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation_id: hvState.confirmationId,
          high_value_token: hvState.highValueToken,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "High-value order failed.");
        return;
      }
      setHvState(null);
      await refreshCart();
      router.push(`/orders/${data.order_id}`);
    } finally {
      setPlacing(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="container" style={{ maxWidth: 920, paddingBottom: 100 }}>
        <div style={{ marginBottom: 14 }}>
          <Link href="/" style={{ fontSize: 14, color: "var(--ink-secondary)" }}>
            ← All restaurants
          </Link>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {!menu && !error && <p style={{ color: "var(--ink-muted)" }}>Loading menu...</p>}

        {menu && (
          <>
            <section className="card card-pad" style={{ marginBottom: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0 }}>{menu.restaurant.name}</h1>
                    {menu.restaurant.is_open ? (
                      <span className="badge badge-veg">Open</span>
                    ) : (
                      <span className="badge badge-danger">Closed</span>
                    )}
                  </div>
                  <p style={{ margin: 0, fontSize: 14, color: "var(--ink-secondary)" }}>
                    {menu.restaurant.cuisine} · {menu.restaurant.city} · Hours {menu.restaurant.open_hours}
                  </p>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                    <span className="badge badge-veg">Diet lock: {menu.effective_diet}</span>
                    {menu.excluded_allergens.map((a) => (
                      <span key={a} className="badge badge-warn">
                        Blocked: {a.replace("_", " ")}
                      </span>
                    ))}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                  <span className="rating-pill" style={{ fontSize: 14, padding: "5px 10px" }}>
                    ★ {menu.restaurant.rating.toFixed(1)}
                  </span>
                  {menu.restaurant.is_open && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        const res = await fetch("/api/group-orders", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ restaurant_id: menu.restaurant.id }),
                        });
                        const data = await res.json();
                        if (res.ok && data.share_url) {
                          setGroupUrl(data.share_url);
                          void navigator.clipboard?.writeText(data.share_url);
                        }
                      }}
                    >
                      Start Group Order
                    </button>
                  )}
                </div>
              </div>
              {groupUrl && (
                <div className="alert alert-success" style={{ marginTop: 12, marginBottom: 0, fontSize: 13 }}>
                  Group order link created &amp; copied:{" "}
                  <Link href={groupUrl} style={{ fontWeight: 700, textDecoration: "underline" }}>
                    {groupUrl}
                  </Link>
                </div>
              )}
            </section>

            {/* High-value second confirmation dialog */}
            {hvState && (
              <div className="alert alert-warn" role="alertdialog" aria-label="High value confirmation">
                <div style={{ fontWeight: 800, marginBottom: 6 }}>
                  High-Value Confirmation Required (above ₹2,000)
                </div>
                <p style={{ margin: "0 0 10px", fontSize: 14 }}>
                  Your UPI test payment succeeded. Because the order total is{" "}
                  <strong>₹{hvState.total}</strong>, please confirm one more time to place it.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    disabled={placing}
                    className="btn btn-primary btn-sm"
                    onClick={() => void confirmHighValueOrder()}
                  >
                    {placing ? "Placing..." : `Yes, place ₹${hvState.total} order`}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setHvState(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {menu.dishes.map((d) => {
                const qty = qtyInCart(d.id);
                return (
                  <div
                    key={d.id}
                    className="card"
                    style={{
                      padding: 16,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 16,
                      opacity: d.allowed ? 1 : 0.65,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span
                          className={
                            d.veg_type === "veg"
                              ? "veg-dot"
                              : d.veg_type === "egg"
                                ? "egg-dot"
                                : "nonveg-dot"
                          }
                          aria-hidden="true"
                        />
                        <strong style={{ fontSize: 15 }}>{d.name}</strong>
                        {d.jain_friendly && <span className="badge badge-veg" style={{ fontSize: 11 }}>Jain</span>}
                        <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                          {"🌶".repeat(Math.min(d.spice_level, 5)) || "Mild"} · ★ {d.rating.toFixed(1)} · {d.eta_minutes} min
                        </span>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>₹{d.price}</div>
                      {d.allergens.length > 0 && (
                        <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                          Allergens: {d.allergens.join(", ")}
                        </div>
                      )}
                      {!d.allowed && (
                        <div style={{ fontSize: 12, color: "var(--danger)", fontWeight: 600, marginTop: 4 }}>
                          Blocked: {d.blocked_reasons.join(" · ")}
                        </div>
                      )}
                      {d.warnings && d.warnings.length > 0 && (
                        <div style={{ fontSize: 12, color: "var(--warn)", marginTop: 4 }}>
                          Note: {d.warnings.join(" · ")}
                        </div>
                      )}
                    </div>

                    <div style={{ flexShrink: 0 }}>
                      {!d.allowed ? (
                        <button type="button" className="btn btn-secondary btn-sm" disabled>
                          Unavailable
                        </button>
                      ) : qty > 0 ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            disabled={busyDish === d.id}
                            className="btn btn-secondary btn-sm"
                            onClick={() => void updateDish(d.id, qty - 1)}
                          >
                            −
                          </button>
                          <strong style={{ minWidth: 20, textAlign: "center" }}>{qty}</strong>
                          <button
                            type="button"
                            disabled={busyDish === d.id}
                            className="btn btn-primary btn-sm"
                            onClick={() => void updateDish(d.id, qty + 1)}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busyDish === d.id}
                          className="btn btn-primary btn-sm"
                          onClick={() => void updateDish(d.id, 1)}
                        >
                          {busyDish === d.id ? "..." : "ADD"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {cart && cart.items.length > 0 && (
              <div className="sticky-cart-bar" style={{ flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>
                    {cart.items.reduce((a, b) => a + b.quantity, 0)} item(s) · ₹{cart.total}
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.9 }}>
                    {cart.restaurant?.name} · ETA {cart.eta_minutes ?? "?"} min
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    disabled={placing}
                    className="btn"
                    style={{ background: "#fff", color: "#15803d", fontWeight: 800 }}
                    onClick={() => setUpiOpen(true)}
                  >
                    {placing ? "Placing..." : "Pay Now (UPI)"}
                  </button>
                  <button
                    type="button"
                    disabled={placing}
                    className="btn"
                    style={{
                      background: "rgba(255,255,255,0.16)",
                      color: "#fff",
                      border: "1px solid rgba(255,255,255,0.45)",
                      fontWeight: 700,
                    }}
                    onClick={() => void finalizeOrderAfterUpi()}
                  >
                    {placing ? "Placing..." : "Pay Later"}
                  </button>
                </div>
              </div>
            )}

            <RazorpayUpiModal
              open={upiOpen}
              amount={cart?.total ?? 0}
              restaurantName={cart?.restaurant?.name}
              onClose={() => setUpiOpen(false)}
              onSuccess={() => {
                setUpiOpen(false);
                void finalizeOrderAfterUpi();
              }}
            />
          </>
        )}
      </main>
    </>
  );
}
