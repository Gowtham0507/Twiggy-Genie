import Link from "next/link";
import { Navbar } from "@/components/Navbar";

export default function LandingPage() {
  return (
    <>
      <Navbar />
      <main className="container">
        <section className="hero">
          <div>
            <span className="badge badge-brand" style={{ marginBottom: 14 }}>
              Live in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai &amp; Pune
            </span>
            <h1 className="hero-title">
              Order what you crave.
              <br />
              Never what hurts you.
            </h1>
            <p className="hero-sub">
              Tell Genie what you want in plain English or Hinglish — spicy under ₹300, no
              peanuts, delivered in 30 minutes. Every diet rule, allergen check, budget cap, and
              order confirmation is enforced in server code.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              <Link href="/signup" className="btn btn-primary btn-lg">
                Start ordering
              </Link>
              <Link href="/login" className="btn btn-secondary btn-lg">
                Log in (Demo available)
              </Link>
            </div>
            <p style={{ marginTop: 14, fontSize: 13, color: "var(--ink-muted)" }}>
              Judge demo: <strong>demo@twiggy.app</strong> · password{" "}
              <strong>twiggy-demo-2026</strong>
            </p>
          </div>

          <div className="card card-pad" style={{ background: "var(--surface)" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <span style={{ fontWeight: 700, fontSize: 14 }}>Order preview</span>
              <span className="badge badge-veg">Veg · Peanut-free</span>
            </div>
            <div
              style={{
                background: "var(--surface-muted)",
                borderRadius: 10,
                padding: 12,
                fontSize: 13,
                color: "var(--ink-secondary)",
                marginBottom: 14,
              }}
            >
              &ldquo;Order something spicy under ₹300 that arrives in 30 minutes, no peanuts,
              I&apos;m vegetarian.&rdquo;
            </div>
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 }}>
                  <span className="veg-dot" aria-hidden="true" />
                  Mysore Masala Dosa × 1
                </span>
                <span style={{ fontWeight: 700, fontSize: 14 }}>₹272</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-muted)", marginBottom: 12 }}>
                Sweet Corner 85 · Spice 4/5 · ETA 17 min · MG Road, Bengaluru
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <span className="btn btn-primary btn-sm" style={{ flex: 1, cursor: "default" }}>
                  Confirm ₹272
                </span>
                <span className="btn btn-secondary btn-sm" style={{ cursor: "default" }}>
                  Change
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="feature-grid" aria-label="Platform highlights">
          <div className="card card-pad">
            <h2 style={{ fontSize: 16, margin: "0 0 6px" }}>Hard dietary &amp; allergen locks</h2>
            <p style={{ margin: 0, fontSize: 14, color: "var(--ink-secondary)" }}>
              Supports Veg, Jain, Eggetarian, and Non-veg plus allergen synonyms (groundnut,
              milk, cashew, prawn, moongfali) checked on every add, preview, and order.
            </p>
          </div>
          <div className="card card-pad">
            <h2 style={{ fontSize: 16, margin: "0 0 6px" }}>Remote MCP server at /mcp</h2>
            <p style={{ margin: 0, fontSize: 14, color: "var(--ink-secondary)" }}>
              Connect Cursor, Claude Desktop, Antigravity, or MCP Inspector with your personal
              Bearer token. Every tool uses typed Zod schemas and per-user isolation.
            </p>
          </div>
          <div className="card card-pad">
            <h2 style={{ fontSize: 16, margin: "0 0 6px" }}>Two-step confirmation &amp; live tracking</h2>
            <p style={{ margin: 0, fontSize: 14, color: "var(--ink-secondary)" }}>
              Orders never place without your explicit yes and a valid confirmation ID. Above
              ₹2,000, a second confirmation is required. Live status streams over SSE.
            </p>
          </div>
        </section>
      </main>
    </>
  );
}
