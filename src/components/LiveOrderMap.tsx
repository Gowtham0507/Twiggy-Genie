"use client";

import { useMemo } from "react";

const STAGE_PROGRESS: Record<string, number> = {
  PLACED: 0.04,
  ACCEPTED: 0.14,
  PREPARING: 0.28,
  OUT_FOR_DELIVERY: 0.68,
  DELIVERED: 1,
  CANCELLED: 0,
};

const STAGE_CAPTION: Record<string, string> = {
  PLACED: "Order sent to kitchen",
  ACCEPTED: "Restaurant accepted — rider assigned",
  PREPARING: "Chef is preparing your meal",
  OUT_FOR_DELIVERY: "Delivery partner is on the way",
  DELIVERED: "Delivered at your doorstep",
  CANCELLED: "Order cancelled",
};

const ROUTE_P0 = { x: 118, y: 224 }; // Restaurant pin
const ROUTE_P1 = { x: 220, y: 92 };
const ROUTE_P2 = { x: 425, y: 218 };
const ROUTE_P3 = { x: 526, y: 102 }; // User home pin
const ROUTE_D = `M ${ROUTE_P0.x} ${ROUTE_P0.y} C ${ROUTE_P1.x} ${ROUTE_P1.y}, ${ROUTE_P2.x} ${ROUTE_P2.y}, ${ROUTE_P3.x} ${ROUTE_P3.y}`;

/**
 * Interactive simulated city map projecting real restaurant (lat/lng) and user coordinates.
 * Renders cleanly with pure SVG (no tile server keys, CORS, or CSP failures).
 */
export function LiveOrderMap({
  restaurantName,
  restaurantLat,
  restaurantLng,
  userLat,
  userLng,
  address,
  status,
  etaMinutes,
  riderProgressOverride,
}: {
  restaurantName: string;
  restaurantLat?: number;
  restaurantLng?: number;
  userLat?: number;
  userLng?: number;
  address: string;
  status: string;
  etaMinutes: number;
  riderProgressOverride?: number;
}) {
  const t = useMemo(() => {
    if (typeof riderProgressOverride === "number") return Math.max(0, Math.min(1, riderProgressOverride));
    return STAGE_PROGRESS[status] ?? 0.05;
  }, [status, riderProgressOverride]);

  const p0 = ROUTE_P0;
  const p3 = ROUTE_P3;

  const riderPos = useMemo(() => {
    const u = 1 - t;
    const x =
      u * u * u * ROUTE_P0.x +
      3 * u * u * t * ROUTE_P1.x +
      3 * u * t * t * ROUTE_P2.x +
      t * t * t * ROUTE_P3.x;
    const y =
      u * u * u * ROUTE_P0.y +
      3 * u * u * t * ROUTE_P1.y +
      3 * u * t * t * ROUTE_P2.y +
      t * t * t * ROUTE_P3.y;
    return { x, y };
  }, [t]);

  const remainingEta =
    status === "DELIVERED"
      ? 0
      : status === "CANCELLED"
        ? 0
        : Math.max(1, Math.round(etaMinutes * (1 - t * 0.92)));

  const distLabel = useMemo(() => {
    if (
      restaurantLat === undefined ||
      restaurantLng === undefined ||
      userLat === undefined ||
      userLng === undefined
    ) {
      return "Live city route";
    }
    const R = 6371;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(userLat - restaurantLat);
    const dLng = toRad(userLng - restaurantLng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(restaurantLat)) * Math.cos(toRad(userLat)) * Math.sin(dLng / 2) ** 2;
    const km = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return `${km.toFixed(1)} km total`;
  }, [restaurantLat, restaurantLng, userLat, userLng]);

  const routeD = ROUTE_D;

  return (
    <div className="map-card">
      <div className="map-top-bar">
        <div>
          <span className="map-live-dot" aria-hidden="true" />
          <strong style={{ fontSize: 13 }}>{STAGE_CAPTION[status] ?? status}</strong>
        </div>
        <span className="badge" style={{ background: "#fff", fontSize: 11 }}>
          {status === "DELIVERED"
            ? "Arrived"
            : status === "CANCELLED"
              ? "Stopped"
              : `ETA ${remainingEta} min · ${distLabel}`}
        </span>
      </div>

      <svg
        viewBox="0 0 640 320"
        className="map-svg"
        role="img"
        aria-label={`Simulated delivery map from ${restaurantName} to ${address}. Current status: ${status}.`}
      >
        {/* Soft urban map base */}
        <rect width="640" height="320" fill="#eef1ec" />

        {/* Green parks */}
        <path d="M 18 28 Q 95 16 140 72 Q 112 118 32 108 Z" fill="#dcecd6" />
        <path d="M 465 210 Q 545 190 618 232 Q 605 296 488 290 Z" fill="#dcecd6" />
        <ellipse cx="320" cy="52" rx="48" ry="26" fill="#dcecd6" />

        {/* Subtle lake / water body */}
        <path d="M 272 252 Q 332 232 396 266 Q 382 308 295 304 Z" fill="#cde5f5" />

        {/* Secondary street grid */}
        <g stroke="#ffffff" strokeWidth="6" strokeLinecap="round" opacity="0.9">
          <line x1="0" y1="74" x2="640" y2="96" />
          <line x1="0" y1="158" x2="640" y2="142" />
          <line x1="0" y1="238" x2="640" y2="254" />
          <line x1="120" y1="0" x2="108" y2="320" />
          <line x1="252" y1="0" x2="274" y2="320" />
          <line x1="398" y1="0" x2="378" y2="320" />
          <line x1="532" y1="0" x2="518" y2="320" />
        </g>

        {/* Major arterial road */}
        <path
          d="M 0 288 C 160 220, 290 128, 640 58"
          fill="none"
          stroke="#f8e9c9"
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Planned delivery route (dashed) */}
        <path
          d={routeD}
          fill="none"
          stroke="#b6b1a6"
          strokeWidth="5"
          strokeDasharray="10 8"
          strokeLinecap="round"
        />

        {/* Completed progress route */}
        {status !== "CANCELLED" && (
          <path
            d={routeD}
            fill="none"
            stroke="#e14d12"
            strokeWidth="5"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${Math.round(t * 100)} 100`}
            style={{ transition: "stroke-dasharray 700ms ease" }}
          />
        )}

        {/* Restaurant pin */}
        <g transform={`translate(${p0.x}, ${p0.y})`}>
          <circle r="16" fill="#e14d12" opacity="0.16" />
          <circle r="10" fill="#e14d12" stroke="#fff" strokeWidth="3" />
          <text y="4" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="800">
            K
          </text>
          <rect x="-56" y="16" width="112" height="22" rx="6" fill="#1c1917" opacity="0.9" />
          <text x="0" y="31" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="600">
            {restaurantName.slice(0, 18)}
          </text>
        </g>

        {/* Customer home pin */}
        <g transform={`translate(${p3.x}, ${p3.y})`}>
          <circle r="16" fill="#15803d" opacity="0.16" />
          <circle r="10" fill="#15803d" stroke="#fff" strokeWidth="3" />
          <text y="4" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="800">
            H
          </text>
          <rect x="-58" y="-38" width="116" height="22" rx="6" fill="#15803d" />
          <text x="0" y="-23" textAnchor="middle" fill="#fff" fontSize="10" fontWeight="600">
            {address.split(",")[0]?.slice(0, 18) || "Your Address"}
          </text>
        </g>

        {/* Animated delivery rider marker */}
        {status !== "CANCELLED" && (
          <g
            transform={`translate(${riderPos.x}, ${riderPos.y})`}
            style={{ transition: "transform 700ms cubic-bezier(.22,.61,.36,1)" }}
          >
            {status === "OUT_FOR_DELIVERY" && (
              <circle r="22" fill="#e14d12" opacity="0.22" className="map-pulse" />
            )}
            <circle r="14" fill="#fff" stroke="#1c1917" strokeWidth="2.5" />
            <text y="5" textAnchor="middle" fontSize="13">
              {status === "PREPARING" ? "🍳" : status === "DELIVERED" ? "✅" : "🛵"}
            </text>
          </g>
        )}

        {/* Map corner coordinates badge */}
        <g transform="translate(14, 286)">
          <rect width="196" height="22" rx="5" fill="#fff" opacity="0.92" />
          <text x="8" y="15" fill="#57534e" fontSize="10" fontFamily="monospace">
            {restaurantLat !== undefined && restaurantLng !== undefined
              ? `${restaurantLat.toFixed(4)}, ${restaurantLng.toFixed(4)} · Simulated`
              : "Simulated Live Route"}
          </text>
        </g>
      </svg>
    </div>
  );
}
