"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";

const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];

interface GroupData {
  id: string;
  title: string;
  city: string;
  status: string;
  order_id: string | null;
  expires_at: string;
  restaurant: { id: string; name: string; city: string; cuisine: string; is_open: boolean } | null;
  items: Array<{
    id: string;
    guest_name: string;
    guest_diet: string;
    guest_allergens: string[];
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  total: number;
  menu: Array<{
    id: string;
    name: string;
    veg_type: string;
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
  }>;
}

export default function GroupOrderPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [group, setGroup] = useState<GroupData | null>(null);
  const [error, setError] = useState("");
  const [guestMsg, setGuestMsg] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestDiet, setGuestDiet] = useState<"veg" | "jain" | "eggetarian" | "nonveg">("veg");
  const [guestAllergens, setGuestAllergens] = useState<string[]>([]);
  const [qty, setQty] = useState(1);

  const [preview, setPreview] = useState<{
    confirmation_id: string;
    total: number;
    eta_minutes: number;
    requires_second_confirmation: boolean;
    high_value_token?: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const res = await fetch(`/api/group-orders/${token}`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Group order not found.");
      return;
    }
    setGroup(data);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function addDish(dishId: string) {
    setError("");
    setGuestMsg("");
    if (!guestName.trim()) {
      setError("Please enter your name first.");
      return;
    }
    const res = await fetch(`/api/group-orders/${token}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guest_name: guestName.trim(),
        guest_diet: guestDiet,
        guest_allergens: guestAllergens,
        dish_id: dishId,
        quantity: qty,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not add item.");
      return;
    }
    setGroup(data);
    setGuestMsg("Added safely for your profile!");
  }

  async function hostPreview() {
    setError("");
    const res = await fetch(`/api/group-orders/${token}/preview`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Only the host can preview this group order.");
      return;
    }
    setPreview(data);
  }

  async function hostPlace() {
    if (!preview) return;
    setError("");
    const res = await fetch(`/api/group-orders/${token}/place`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirmation_id: preview.confirmation_id,
        high_value_token: preview.high_value_token,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" && data.high_value_token) {
        setPreview({ ...preview, high_value_token: data.high_value_token });
        setError(`Total ₹${preview.total} is above ₹2,000. Click Confirm again to place.`);
        return;
      }
      setError(data.message ?? "Could not place order.");
      return;
    }
    setPreview(null);
    await load();
  }

  return (
    <>
      <Navbar />
      <main className="container">
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {guestMsg && (
          <div className="alert alert-success" role="status">
            {guestMsg}
          </div>
        )}

        {!group ? (
          <p style={{ color: "var(--ink-muted)" }}>Loading group order...</p>
        ) : (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <section className="card card-pad">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <h1 style={{ fontSize: 22, margin: 0, fontWeight: 800 }}>{group.title}</h1>
                <span className="badge badge-brand">{group.status}</span>
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-secondary)", margin: "0 0 16px" }}>
                {group.restaurant?.name} · {group.restaurant?.cuisine} · {group.city} · Expires{" "}
                {new Date(group.expires_at).toLocaleTimeString()}
              </p>

              {group.order_id && (
                <div className="alert alert-success">
                  Group order placed!{" "}
                  <Link href={`/orders/${group.order_id}`} style={{ fontWeight: 700, textDecoration: "underline" }}>
                    Track {group.order_id}
                  </Link>
                </div>
              )}

              <h2 style={{ fontSize: 16, margin: "0 0 10px" }}>Group Cart (₹{group.total})</h2>
              {group.items.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--ink-muted)" }}>No guest items added yet.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
                  {group.items.map((it) => (
                    <div key={it.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, borderBottom: "1px solid var(--border)", paddingBottom: 6 }}>
                      <div>
                        <strong>{it.guest_name}</strong> ({it.guest_diet}
                        {it.guest_allergens.length ? `, no ${it.guest_allergens.join("/")}` : ""})
                        <div>
                          {it.dish_name} × {it.quantity}
                        </div>
                      </div>
                      <strong>₹{it.line_total}</strong>
                    </div>
                  ))}
                </div>
              )}

              {group.status === "OPEN" && (
                <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                  <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "0 0 8px" }}>
                    Host controls (only the signed-in host can preview &amp; place):
                  </p>
                  {!preview ? (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void hostPreview()}>
                      Preview group order
                    </button>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void hostPlace()}>
                      {preview.high_value_token
                        ? `Second Confirm & Place ₹${preview.total}`
                        : `Confirm & Place ₹${preview.total}`}
                    </button>
                  )}
                </div>
              )}
            </section>

            {group.status === "OPEN" && (
              <section className="card card-pad">
                <h2 style={{ fontSize: 18, margin: "0 0 12px" }}>Add Your Dish (checked against your diet)</h2>
                <div className="grid-2">
                  <div className="field">
                    <label className="label" htmlFor="g-name">Your name</label>
                    <input id="g-name" className="input" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Ananya" />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="g-diet">Your diet</label>
                    <select id="g-diet" className="select" value={guestDiet} onChange={(e) => setGuestDiet(e.target.value as typeof guestDiet)}>
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-veg</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <span className="label">Your allergens</span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {ALLERGENS.map((a) => {
                      const active = guestAllergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          className={`chip-btn ${active ? "chip-btn-active" : ""}`}
                          onClick={() =>
                            setGuestAllergens((p) => (active ? p.filter((x) => x !== a) : [...p, a]))
                          }
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="field" style={{ maxWidth: 120 }}>
                  <label className="label" htmlFor="g-qty">Qty</label>
                  <input id="g-qty" type="number" min={1} max={50} className="input" value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 380, overflowY: "auto" }}>
                  {group.menu.map((d) => (
                    <div key={d.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, border: "1px solid var(--border)", borderRadius: 8, padding: "8px 10px", fontSize: 13 }}>
                      <div>
                        <strong>{d.name}</strong>
                        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                          ₹{d.price} · {d.veg_type}{d.jain_friendly ? " · jain" : ""} · spice {d.spice_level}
                          {d.allergens.length ? ` · ${d.allergens.join(", ")}` : ""}
                        </div>
                      </div>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void addDish(d.id)}>
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </>
  );
}
