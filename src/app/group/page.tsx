"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";

interface RestOption {
  id: string;
  name: string;
  cuisine: string;
  city: string;
  rating: number;
  eta_minutes: number;
  is_open: boolean;
}

interface PastGroup {
  id: string;
  title: string;
  restaurant_name: string;
  city: string;
  status: string;
  order_id: string | null;
  expires_at: string;
}

export default function GroupOrdersIndexPage() {
  const router = useRouter();
  const [city, setCity] = useState("Bengaluru");
  const [restaurants, setRestaurants] = useState<RestOption[]>([]);
  const [selectedRest, setSelectedRest] = useState("");
  const [title, setTitle] = useState("");
  const [past, setPast] = useState<PastGroup[]>([]);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function init() {
      try {
        const pRes = await fetch("/api/profile");
        if (pRes.status === 401) {
          router.push("/login?next=/group");
          return;
        }
        const profile = await pRes.json();
        const userCity = profile.city ?? "Bengaluru";
        setCity(userCity);

        const [catRes, listRes] = await Promise.all([
          fetch(`/api/catalog?city=${encodeURIComponent(userCity)}`),
          fetch("/api/group-orders"),
        ]);
        if (catRes.ok) {
          const catData = await catRes.json();
          const openRests = ((catData.restaurants ?? []) as RestOption[]).filter((r) => r.is_open);
          setRestaurants(openRests);
          if (openRests[0]) setSelectedRest(openRests[0].id);
        }
        if (listRes.ok) {
          const lData = await listRes.json();
          setPast(lData.group_orders ?? []);
        }
      } catch {
        setError("Failed to load group orders.");
      } finally {
        setLoading(false);
      }
    }
    void init();
  }, [router]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRest) return;
    setCreating(true);
    setError("");
    setCreatedUrl(null);
    try {
      const res = await fetch("/api/group-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurant_id: selectedRest,
          title: title.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Could not create group order.");
        return;
      }
      setCreatedUrl(data.share_url);
      void navigator.clipboard?.writeText(data.share_url);
      setTitle("");
      const listRes = await fetch("/api/group-orders");
      if (listRes.ok) {
        const lData = await listRes.json();
        setPast(lData.group_orders ?? []);
      }
    } catch {
      setError("Network error while creating group order.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="container" style={{ maxWidth: 880 }}>
        <div style={{ marginBottom: 20 }}>
          <span className="badge badge-brand" style={{ marginBottom: 8 }}>
            Shared Link Ordering
          </span>
          <h1 style={{ fontSize: 28, fontWeight: 800, margin: "0 0 6px" }}>Group Orders</h1>
          <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: 0 }}>
            Start an expiring 2-hour share link for any open restaurant in <strong>{city}</strong>.
            Each friend adds items checked against <strong>their own</strong> diet and allergens —
            only you (the host) can preview and place the final order.
          </p>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <p style={{ color: "var(--ink-muted)" }}>Loading restaurants...</p>
        ) : (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <section className="card card-pad">
              <h2 style={{ fontSize: 18, fontWeight: 800, margin: "0 0 14px" }}>
                Create a Share Link
              </h2>
              <form onSubmit={handleCreate}>
                <div className="field">
                  <label className="label" htmlFor="grp-rest">
                    Choose restaurant ({city})
                  </label>
                  <select
                    id="grp-rest"
                    className="select"
                    value={selectedRest}
                    onChange={(e) => setSelectedRest(e.target.value)}
                  >
                    {restaurants.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.cuisine} (★ {r.rating.toFixed(1)}, {r.eta_minutes}m)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label className="label" htmlFor="grp-title">
                    Group order name (optional)
                  </label>
                  <input
                    id="grp-title"
                    className="input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Friday Team Lunch"
                    maxLength={80}
                  />
                </div>

                <button
                  type="submit"
                  disabled={creating || !selectedRest}
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                >
                  {creating ? "Creating link..." : "Create 2-hour share link"}
                </button>
              </form>

              {createdUrl && (
                <div className="alert alert-success" style={{ marginTop: 14, marginBottom: 0 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Share link ready!</div>
                  <div style={{ fontSize: 12, wordBreak: "break-all", marginBottom: 8 }}>
                    {createdUrl}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(createdUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                    >
                      {copied ? "Copied!" : "Copy link"}
                    </button>
                    <Link href={createdUrl} className="btn btn-primary btn-sm">
                      Open Group Order →
                    </Link>
                  </div>
                </div>
              )}
            </section>

            <section className="card card-pad">
              <h2 style={{ fontSize: 18, fontWeight: 800, margin: "0 0 12px" }}>
                Your Group Orders
              </h2>
              {past.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                  No group orders yet. Create one on the left to share with friends.
                </p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {past.map((g) => (
                    <div
                      key={g.id}
                      style={{
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        padding: 12,
                        fontSize: 13,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong>{g.title}</strong>
                        <span
                          className={`badge ${
                            g.status === "OPEN"
                              ? "badge-veg"
                              : g.status === "PLACED"
                                ? "badge-brand"
                                : "badge-danger"
                          }`}
                        >
                          {g.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 4 }}>
                        {g.restaurant_name} · {g.city} · Expires{" "}
                        {new Date(g.expires_at).toLocaleTimeString()}
                      </div>
                      {g.order_id && (
                        <div style={{ marginTop: 6 }}>
                          <Link
                            href={`/orders/${g.order_id}`}
                            style={{ color: "var(--brand)", fontWeight: 600, fontSize: 12, textDecoration: "underline" }}
                          >
                            Track placed order {g.order_id}
                          </Link>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </>
  );
}
