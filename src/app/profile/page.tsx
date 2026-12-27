"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];

interface ProfileData {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  default_budget: number | null;
}

interface TokenRow {
  id: string;
  label: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [newTokenLabel, setNewTokenLabel] = useState("Cursor MCP");
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [origin, setOrigin] = useState("https://twiggy-genie-sigma-weld.vercel.app");

  useEffect(() => {
    setOrigin(window.location.origin);
    async function load() {
      try {
        const [pRes, tRes] = await Promise.all([fetch("/api/profile"), fetch("/api/tokens")]);
        if (pRes.status === 401) {
          router.push("/login");
          return;
        }
        const pData = await pRes.json();
        const tData = await tRes.json();
        setProfile(pData);
        setTokens(tData.tokens ?? []);
      } catch {
        setErrorMsg("Failed to load profile.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: profile.address,
          city: profile.city,
          diet: profile.diet,
          allergens: profile.allergens,
          default_budget: profile.default_budget,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message ?? "Could not save profile.");
        return;
      }
      setProfile(data);
      setStatusMsg("Profile saved.");
    } catch {
      setErrorMsg("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function createToken() {
    setErrorMsg("");
    const res = await fetch("/api/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: newTokenLabel.trim() || "default" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.message ?? "Failed to create token.");
      return;
    }
    setFreshToken(data.token);
    const listRes = await fetch("/api/tokens");
    const listData = await listRes.json();
    setTokens(listData.tokens ?? []);
  }

  async function revokeToken(id: string) {
    const res = await fetch(`/api/tokens/${id}`, { method: "DELETE" });
    if (res.ok) {
      setTokens((prev) =>
        prev.map((t) => (t.id === id ? { ...t, revokedAt: new Date().toISOString() } : t)),
      );
    }
  }

  function copy(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  const displayToken = freshToken ?? "<YOUR_MCP_TOKEN>";
  const antigravityCfg = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          serverUrl: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${displayToken}` },
        },
      },
    },
    null,
    2,
  );
  const cursorCfg = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${displayToken}` },
        },
      },
    },
    null,
    2,
  );
  const claudeCfg = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          command: "npx",
          args: ["-y", "mcp-remote", `${origin}/mcp`, "--header", `Authorization: Bearer ${displayToken}`],
        },
      },
    },
    null,
    2,
  );

  return (
    <>
      <Navbar />
      <main className="container">
        <h1 style={{ fontSize: 26, fontWeight: 800, margin: "0 0 6px" }}>Profile &amp; MCP Access</h1>
        <p style={{ fontSize: 14, color: "var(--ink-secondary)", margin: "0 0 24px" }}>
          Changes to your address, diet, allergies, and budget take effect immediately across the
          web app and MCP server.
        </p>

        {loading && <p style={{ color: "var(--ink-muted)" }}>Loading profile...</p>}
        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="alert alert-success" role="status">
            {statusMsg}
          </div>
        )}

        {profile && (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <section className="card card-pad">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Delivery &amp; Diet Preferences</h2>
              <form onSubmit={saveProfile}>
                <div className="field">
                  <label className="label" htmlFor="p-city">
                    City
                  </label>
                  <select
                    id="p-city"
                    className="select"
                    value={profile.city}
                    onChange={(e) => setProfile({ ...profile, city: e.target.value })}
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label className="label" htmlFor="p-address">
                    Delivery address (cannot be changed by AI tools)
                  </label>
                  <input
                    id="p-address"
                    className="input"
                    required
                    value={profile.address}
                    onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                  />
                </div>

                <div className="field">
                  <label className="label" htmlFor="p-diet">
                    Dietary preference
                  </label>
                  <select
                    id="p-diet"
                    className="select"
                    value={profile.diet}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        diet: e.target.value as ProfileData["diet"],
                      })
                    }
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-vegetarian</option>
                  </select>
                </div>

                <div className="field">
                  <label className="label" htmlFor="p-budget">
                    Default budget (₹)
                  </label>
                  <input
                    id="p-budget"
                    type="number"
                    min={50}
                    className="input"
                    value={profile.default_budget ?? ""}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        default_budget: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder="No limit"
                  />
                </div>

                <div className="field">
                  <span className="label">Blocked allergens</span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {ALLERGENS.map((a) => {
                      const active = profile.allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          className={`chip-btn ${active ? "chip-btn-active" : ""}`}
                          aria-pressed={active}
                          onClick={() =>
                            setProfile({
                              ...profile,
                              allergens: active
                                ? profile.allergens.filter((x) => x !== a)
                                : [...profile.allergens, a],
                            })
                          }
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button type="submit" disabled={saving} className="btn btn-primary">
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </form>
            </section>

            <section className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <h2 style={{ fontSize: 18, margin: "0 0 6px" }}>Personal MCP Tokens</h2>
                <p style={{ fontSize: 13, color: "var(--ink-secondary)", margin: 0 }}>
                  Tokens are stored as SHA-256 hashes only. Copy a newly created token immediately.
                </p>
              </div>

              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="input"
                  value={newTokenLabel}
                  onChange={(e) => setNewTokenLabel(e.target.value)}
                  placeholder="Token label (e.g. Cursor)"
                  aria-label="New token label"
                />
                <button type="button" className="btn btn-primary" onClick={() => void createToken()}>
                  Create
                </button>
              </div>

              {freshToken && (
                <div className="alert alert-warn" style={{ marginBottom: 0 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>
                    Copy your new token (shown once):
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <code style={{ wordBreak: "break-all", fontSize: 12, flex: 1 }}>
                      {freshToken}
                    </code>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => copy("fresh", freshToken)}
                    >
                      {copiedKey === "fresh" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              )}

              {tokens.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                  No MCP tokens created yet.
                </p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {tokens.map((t) => (
                    <div
                      key={t.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 13,
                      }}
                    >
                      <div>
                        <strong>{t.label}</strong>{" "}
                        {t.revokedAt ? (
                          <span className="badge badge-danger">Revoked</span>
                        ) : (
                          <span className="badge badge-veg">Active</span>
                        )}
                      </div>
                      {!t.revokedAt && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void revokeToken(t.id)}
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong style={{ fontSize: 13 }}>Cursor (mcp.json)</strong>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copy("cursor", cursorCfg)}
                  >
                    {copiedKey === "cursor" ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="code-block">{cursorCfg}</pre>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong style={{ fontSize: 13 }}>Antigravity (.agents/mcp_config.json)</strong>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copy("ag", antigravityCfg)}
                  >
                    {copiedKey === "ag" ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="code-block">{antigravityCfg}</pre>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <strong style={{ fontSize: 13 }}>Claude Desktop (mcp-remote)</strong>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copy("claude", claudeCfg)}
                  >
                    {copiedKey === "claude" ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="code-block">{claudeCfg}</pre>
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
