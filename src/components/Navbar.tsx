"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface UserSummary {
  name: string;
  city: string;
  diet: string;
}

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<UserSummary | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.name) setUser({ name: data.name, city: data.city, diet: data.diet });
        else setUser(null);
      })
      .catch(() => {
        if (active) setUser(null);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    router.push("/");
    router.refresh();
  }

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Link href="/" className="brand-mark" aria-label="Twiggy Genie home">
            <span className="brand-icon" aria-hidden="true">
              t
            </span>
            <span>twiggy</span>
            <span className="badge badge-brand" style={{ fontSize: 11, padding: "2px 7px" }}>
              Genie
            </span>
          </Link>
          {user && (
            <span className="badge" style={{ fontSize: 12 }}>
              {user.city} · {user.diet}
            </span>
          )}
        </div>

        <nav className="nav-links" aria-label="Main navigation">
          <Link
            href="/"
            className={`nav-link ${pathname === "/" ? "nav-link-active" : ""}`}
          >
            Restaurants
          </Link>
          <Link
            href="/group"
            className={`nav-link ${pathname?.startsWith("/group") ? "nav-link-active" : ""}`}
          >
            Group Order
          </Link>
          {user ? (
            <>
              <Link
                href="/chat"
                className={`nav-link ${pathname?.startsWith("/chat") ? "nav-link-active" : ""}`}
              >
                Genie Chat
              </Link>
              <Link
                href="/orders"
                className={`nav-link ${pathname?.startsWith("/orders") ? "nav-link-active" : ""}`}
              >
                Orders
              </Link>
              <Link
                href="/profile"
                className={`nav-link ${pathname?.startsWith("/profile") ? "nav-link-active" : ""}`}
              >
                Profile
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="btn btn-secondary btn-sm"
                style={{ marginLeft: 4 }}
              >
                Log out
              </button>
            </>
          ) : user === null ? (
            <>
              <Link href="/login" className="nav-link">
                Log in
              </Link>
              <Link href="/signup" className="btn btn-primary btn-sm">
                Sign up
              </Link>
            </>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
