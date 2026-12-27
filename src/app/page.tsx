"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LoginPromptModal } from "@/components/LoginPromptModal";
import { Navbar } from "@/components/Navbar";

interface FeaturedDish {
  id: string;
  name: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  rating: number;
}

interface RestCard {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes: number;
  min_price: number;
  dish_count: number;
  featured_dishes: FeaturedDish[];
}

interface ProfileSummary {
  name: string;
  city: string;
  diet: string;
  allergens: string[];
  default_budget: number | null;
}

const CUISINE_GRADIENTS: Record<string, string> = {
  "South Indian": "linear-gradient(135deg, #c2410c 0%, #ea580c 100%)",
  "North Indian": "linear-gradient(135deg, #9a3412 0%, #d97706 100%)",
  Biryani: "linear-gradient(135deg, #7c2d12 0%, #b45309 100%)",
  Chinese: "linear-gradient(135deg, #991b1b 0%, #dc2626 100%)",
  "Street Food": "linear-gradient(135deg, #b45309 0%, #eab308 100%)",
  Healthy: "linear-gradient(135deg, #166534 0%, #16a34a 100%)",
  Desserts: "linear-gradient(135deg, #831843 0%, #db2777 100%)",
  Seafood: "linear-gradient(135deg, #0c4a6e 0%, #0284c7 100%)",
};

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<ProfileSummary | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [city, setCity] = useState("Bengaluru");
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [activeCuisine, setActiveCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState<string>("");
  const [minRating, setMinRating] = useState<string>("");

  const [restaurants, setRestaurants] = useState<RestCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [suggestionsCtx, setSuggestionsCtx] = useState<{ label: string; weather: string | null } | null>(null);
  const [suggestions, setSuggestions] = useState<
    Array<{ dish_id: string; dish_name: string; restaurant_name: string; price: number; eta_minutes: number }>
  >([]);

  const [loginPrompt, setLoginPrompt] = useState<{ open: boolean; nextPath: string; title: string }>({
    open: false,
    nextPath: "/",
    title: "Log in to order",
  });

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.name) {
          setUser(d);
          setCity(d.city);
          fetch("/api/suggestions")
            .then((sr) => (sr.ok ? sr.json() : null))
            .then((sd) => {
              if (sd?.context) setSuggestionsCtx({ label: sd.context.label, weather: sd.context.weather });
              if (Array.isArray(sd?.suggestions)) setSuggestions(sd.suggestions);
            })
            .catch(() => {});
        }
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams({ city });
      if (activeCuisine) sp.set("cuisine", activeCuisine);
      if (appliedQuery) sp.set("query", appliedQuery);
      if (vegOnly) sp.set("veg", "true");
      if (maxPrice) sp.set("max_price", maxPrice);
      if (minRating) sp.set("min_rating", minRating);
      const res = await fetch(`/api/catalog?${sp.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setRestaurants(data.restaurants ?? []);
        setCuisines(data.cuisines ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [city, activeCuisine, appliedQuery, vegOnly, maxPrice, minRating]);

  useEffect(() => {
    if (!authChecked) return;
    void loadCatalog();
  }, [authChecked, loadCatalog]);

  function handleOrderClick(nextPath: string, title = "Log in to order") {
    if (!user) {
      setLoginPrompt({ open: true, nextPath, title });
      return;
    }
    router.push(nextPath);
  }

  return (
    <>
      <Navbar />

      {/* Swiggy-inspired dark hero storefront banner */}
      <section className="store-hero">
        <div className="store-hero-inner">
          <div style={{ flex: 1, minWidth: 280 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              <span
                className="badge"
                style={{ background: "rgba(255,255,255,0.14)", color: "#fff", borderColor: "rgba(255,255,255,0.22)" }}
              >
                {user ? `${user.city} · ${user.diet}` : "6 Indian cities · 120 restaurants · 3,000 dishes"}
              </span>
              {user && user.allergens.length > 0 && (
                <span className="badge badge-warn" style={{ fontSize: 11 }}>
                  Blocking: {user.allergens.join(", ")}
                </span>
              )}
              {suggestionsCtx?.weather && (
                <span
                  className="badge"
                  style={{ background: "rgba(22,163,74,0.28)", color: "#dcfce7", borderColor: "rgba(134,239,172,0.4)" }}
                >
                  {suggestionsCtx.weather}
                </span>
              )}
            </div>

            <h1 style={{ fontSize: "clamp(26px, 3.6vw, 40px)", fontWeight: 800, margin: "0 0 8px", letterSpacing: "-0.03em", lineHeight: 1.12 }}>
              Craving something great?
              <br />
              Order safe, every single time.
            </h1>
            <p style={{ fontSize: 15, color: "#d6d3d1", margin: 0, maxWidth: 540 }}>
              Browse kitchens directly or tap the <strong style={{ color: "#fff" }}>Ask Genie</strong> icon
              to order in English or Hinglish with hard diet &amp; allergen checks and simulated Razorpay UPI.
            </p>

            <form
              className="store-search-bar"
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedQuery(query.trim());
              }}
            >
              <select
                aria-label="Select city"
                value={city}
                disabled={Boolean(user)}
                onChange={(e) => {
                  setCity(e.target.value);
                  setActiveCuisine("");
                }}
                style={{
                  border: "none",
                  borderRight: "1px solid var(--border)",
                  paddingRight: 10,
                  background: "transparent",
                  fontWeight: 700,
                  fontSize: 13,
                  color: "var(--ink)",
                  cursor: user ? "default" : "pointer",
                }}
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="store-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search dosa, biryani, paneer, Chinese..."
                aria-label="Search restaurants or dishes"
              />
              <button type="submit" className="btn btn-primary btn-sm" style={{ padding: "9px 16px" }}>
                Search
              </button>
            </form>
          </div>

          <div
            className="card"
            style={{
              background: "rgba(255,255,255,0.08)",
              borderColor: "rgba(255,255,255,0.16)",
              color: "#fff",
              padding: 18,
              minWidth: 250,
              maxWidth: 300,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 700, color: "#fdba74", textTransform: "uppercase", letterSpacing: "0.04em" }}>
              Try Genie AI Ordering
            </div>
            <div style={{ fontSize: 14, margin: "8px 0 12px", color: "#f5f5f4" }}>
              &ldquo;Spicy veg under ₹300 in 30 min, no peanuts&rdquo;
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ width: "100%" }}
              onClick={() => handleOrderClick("/chat", "Log in to order with Genie")}
            >
              Start ordering with Genie
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ width: "100%", marginTop: 8, background: "rgba(255,255,255,0.14)", color: "#fff", borderColor: "rgba(255,255,255,0.28)" }}
              onClick={() => handleOrderClick("/group", "Log in to start a Group Order")}
            >
              Start Group Order
            </button>
            {!user && (
              <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                <Link
                  href="/login"
                  className="btn btn-sm"
                  style={{ flex: 1, background: "#fff", color: "#1c1917", fontSize: 12 }}
                >
                  Log in
                </Link>
                <Link
                  href="/signup"
                  className="btn btn-sm"
                  style={{ flex: 1, background: "transparent", color: "#fff", border: "1px solid rgba(255,255,255,0.45)", fontSize: 12 }}
                >
                  Sign up
                </Link>
              </div>
            )}
            {!user && (
              <div style={{ fontSize: 11, color: "#d6d3d1", marginTop: 8 }}>
                Demo: <strong>demo@twiggy.app</strong> / <strong>twiggy-demo-2026</strong>
              </div>
            )}
          </div>
        </div>
      </section>

      <main className="container" style={{ maxWidth: 1180, paddingTop: 18, paddingBottom: 80 }}>
        {/* Time/weather safe picks when signed in */}
        {user && suggestions.length > 0 && (
          <section className="card card-pad" style={{ marginBottom: 18, padding: "14px 18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {suggestionsCtx?.label ?? "Picked for right now"}
                  {suggestionsCtx?.weather ? ` · ${suggestionsCtx.weather}` : ""}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  Verified safe for your {user.diet} profile
                  {user.allergens.length ? ` (no ${user.allergens.join(", ")})` : ""}
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {suggestions.map((s) => (
                  <button
                    key={s.dish_id}
                    type="button"
                    className="chip-btn"
                    onClick={() => handleOrderClick("/chat", "Log in to order")}
                  >
                    {s.dish_name} · ₹{s.price} · {s.eta_minutes}m
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Cuisine & quick filter strip */}
        <div className="filter-strip" role="group" aria-label="Filter restaurants">
          <button
            type="button"
            className={`chip-btn ${activeCuisine === "" ? "chip-btn-active" : ""}`}
            onClick={() => setActiveCuisine("")}
          >
            All cuisines
          </button>
          {cuisines.map((c) => (
            <button
              key={c}
              type="button"
              className={`chip-btn ${activeCuisine === c ? "chip-btn-active" : ""}`}
              style={{ whiteSpace: "nowrap" }}
              onClick={() => setActiveCuisine(activeCuisine === c ? "" : c)}
            >
              {c}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className={`chip-btn ${vegOnly ? "chip-btn-active" : ""}`}
              onClick={() => setVegOnly((v) => !v)}
            >
              Pure Veg
            </button>
            <button
              type="button"
              className={`chip-btn ${maxPrice === "300" ? "chip-btn-active" : ""}`}
              onClick={() => setMaxPrice(maxPrice === "300" ? "" : "300")}
            >
              Under ₹300
            </button>
            <button
              type="button"
              className={`chip-btn ${minRating === "4" ? "chip-btn-active" : ""}`}
              onClick={() => setMinRating(minRating === "4" ? "" : "4")}
            >
              Ratings 4.0+
            </button>
            {(appliedQuery || activeCuisine || vegOnly || maxPrice || minRating) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setQuery("");
                  setAppliedQuery("");
                  setActiveCuisine("");
                  setVegOnly(false);
                  setMaxPrice("");
                  setMinRating("");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-secondary)", fontWeight: 600 }}>
            {loading ? "Loading..." : `${restaurants.length} restaurant${restaurants.length === 1 ? "" : "s"} in ${city}`}
          </div>
        </div>

        {/* Restaurant Cards Grid */}
        {!loading && restaurants.length === 0 ? (
          <div className="card card-pad" style={{ textAlign: "center", marginTop: 24 }}>
            <p style={{ margin: "0 0 12px", color: "var(--ink-secondary)" }}>
              No restaurants matched your current filters in {city}.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setQuery("");
                setAppliedQuery("");
                setActiveCuisine("");
                setVegOnly(false);
                setMaxPrice("");
                setMinRating("");
              }}
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="rest-grid">
            {restaurants.map((r) => (
              <article key={r.id} className={`rest-card ${!r.is_open ? "rest-card-closed" : ""}`}>
                <div
                  className="rest-banner"
                  style={{
                    background:
                      CUISINE_GRADIENTS[r.cuisine] ??
                      "linear-gradient(135deg, #292524 0%, #57534e 100%)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        background: r.is_open ? "rgba(0,0,0,0.34)" : "rgba(185,28,28,0.85)",
                        padding: "3px 8px",
                        borderRadius: 6,
                      }}
                    >
                      {r.is_open ? `${r.eta_minutes} mins · ${r.open_hours}` : "CLOSED NOW"}
                    </span>
                    <span className="rating-pill">★ {r.rating.toFixed(1)}</span>
                  </div>
                  <div className="rest-banner-cuisine">{r.cuisine}</div>
                </div>

                <div style={{ padding: 14, display: "flex", flexDirection: "column", flex: 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                    <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>{r.name}</h2>
                    <span style={{ fontSize: 12, color: "var(--ink-muted)", flexShrink: 0 }}>
                      {"₹".repeat(r.price_band)}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)", margin: "2px 0 10px" }}>
                    From ₹{r.min_price} · {r.dish_count} dishes · {r.id}
                  </div>

                  <div style={{ flex: 1 }}>
                    {r.featured_dishes.map((d) => (
                      <div key={d.id} className="dish-preview-row">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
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
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {d.name}
                          </span>
                        </span>
                        <span style={{ fontWeight: 700, flexShrink: 0 }}>₹{d.price}</span>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${r.is_open ? "btn-primary" : "btn-secondary"}`}
                      style={{ flex: 1 }}
                      onClick={() =>
                        handleOrderClick(
                          `/restaurants/${r.id}`,
                          r.is_open ? `Log in to order from ${r.name}` : `Log in to view ${r.name} menu`,
                        )
                      }
                    >
                      {r.is_open ? "View Menu & Order" : "Closed · View Menu"}
                    </button>
                    {r.is_open && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        title="Start a shared group order for this restaurant"
                        onClick={() =>
                          handleOrderClick("/group", `Log in to start a group order at ${r.name}`)
                        }
                      >
                        Group
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {/* Footer note explaining testing/eval contract clearly */}
        <footer style={{ marginTop: 40, paddingTop: 18, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, fontSize: 12, color: "var(--ink-muted)" }}>
          <div>
            Twiggy Genie · Commerce API + Remote MCP Server (<code>/mcp</code>) + Genie AI Agent
          </div>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <Link href="/group" style={{ textDecoration: "underline" }}>Group Orders</Link>
            <Link href="/profile" style={{ textDecoration: "underline" }}>MCP Token &amp; Setup</Link>
            <Link href="/orders" style={{ textDecoration: "underline" }}>Track Orders</Link>
            <Link href="/login" style={{ textDecoration: "underline" }}>Demo Login</Link>
          </div>
        </footer>
      </main>

      <LoginPromptModal
        open={loginPrompt.open}
        title={loginPrompt.title}
        nextPath={loginPrompt.nextPath}
        onClose={() => setLoginPrompt((p) => ({ ...p, open: false }))}
      />
    </>
  );
}
