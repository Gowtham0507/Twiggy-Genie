"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/Navbar";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("MG Road, Bengaluru");
  const [diet, setDiet] = useState<"veg" | "jain" | "eggetarian" | "nonveg">("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const parsedBudget = budget.trim() ? Number(budget) : null;
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          city,
          address,
          diet,
          allergens,
          default_budget: parsedBudget && parsedBudget > 0 ? parsedBudget : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Could not create account.");
        return;
      }
      const sp = new URLSearchParams(window.location.search);
      const next = sp.get("next");
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
      router.push(safeNext);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Navbar />
      <main className="container-narrow" style={{ maxWidth: 580 }}>
        <div className="card card-pad">
          <h1 style={{ fontSize: 24, margin: "0 0 6px", fontWeight: 800 }}>Create your account</h1>
          <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 20px" }}>
            Your diet, allergies, and budget are enforced in code on every order.
          </p>

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="name" className="label">
                  Full name
                </label>
                <input
                  id="name"
                  type="text"
                  required
                  className="input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Riya Sharma"
                />
              </div>

              <div className="field">
                <label htmlFor="city" className="label">
                  City
                </label>
                <select
                  id="city"
                  className="select"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="email" className="label">
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  className="input"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="riya@example.com"
                />
              </div>

              <div className="field">
                <label htmlFor="password" className="label">
                  Password (min 8 chars)
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  className="input"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="address" className="label">
                Delivery address
              </label>
              <input
                id="address"
                type="text"
                required
                className="input"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Flat 4B, MG Road"
              />
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="diet" className="label">
                  Dietary preference
                </label>
                <select
                  id="diet"
                  className="select"
                  value={diet}
                  onChange={(e) =>
                    setDiet(e.target.value as "veg" | "jain" | "eggetarian" | "nonveg")
                  }
                >
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain (strict veg)</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-vegetarian</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="budget" className="label">
                  Default budget (₹, optional)
                </label>
                <input
                  id="budget"
                  type="number"
                  min={50}
                  step={10}
                  className="input"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="500"
                />
              </div>
            </div>

            <div className="field">
              <span className="label">Allergens to block</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {ALLERGENS.map((a) => {
                  const active = allergens.includes(a);
                  return (
                    <button
                      key={a}
                      type="button"
                      className={`chip-btn ${active ? "chip-btn-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => toggleAllergen(a)}
                    >
                      {a.replace("_", " ")}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary"
              style={{ width: "100%", marginTop: 6 }}
            >
              {loading ? "Creating account..." : "Create account & start ordering"}
            </button>
          </form>

          <p
            style={{
              marginTop: 18,
              fontSize: 14,
              color: "var(--ink-secondary)",
              textAlign: "center",
            }}
          >
            Already have an account?{" "}
            <Link href="/login" style={{ color: "var(--brand)", fontWeight: 600 }}>
              Log in
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
