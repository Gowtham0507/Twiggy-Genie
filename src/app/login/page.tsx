"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/Navbar";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submitLogin(loginEmail: string, loginPass: string) {
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPass }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Login failed");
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
      <main className="container-narrow">
        <div className="card card-pad">
          <h1 style={{ fontSize: 24, margin: "0 0 6px", fontWeight: 800 }}>Welcome back</h1>
          <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 20px" }}>
            Log in to order with Genie, manage your profile, or grab your MCP token.
          </p>

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitLogin(email, password);
            }}
          >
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
                placeholder="you@example.com"
              />
            </div>

            <div className="field">
              <label htmlFor="password" className="label">
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                className="input"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary"
              style={{ width: "100%", marginTop: 4 }}
            >
              {loading ? "Logging in..." : "Log in"}
            </button>
          </form>

          <div
            style={{
              marginTop: 20,
              paddingTop: 18,
              borderTop: "1px solid var(--border)",
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
              Judge demo account
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-secondary)", margin: "0 0 10px" }}>
              Bengaluru · Veg · Peanut allergy · ₹500 budget
            </p>
            <button
              type="button"
              disabled={loading}
              className="btn btn-secondary"
              style={{ width: "100%" }}
              onClick={() => {
                setEmail("demo@twiggy.app");
                setPassword("twiggy-demo-2026");
                void submitLogin("demo@twiggy.app", "twiggy-demo-2026");
              }}
            >
              Continue as demo@twiggy.app
            </button>
          </div>

          <p
            style={{
              marginTop: 18,
              fontSize: 14,
              color: "var(--ink-secondary)",
              textAlign: "center",
            }}
          >
            New to Twiggy Genie?{" "}
            <Link href="/signup" style={{ color: "var(--brand)", fontWeight: 600 }}>
              Create an account
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
