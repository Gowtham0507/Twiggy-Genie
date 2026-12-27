import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { getCityCentroid, searchRestaurants } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export const dynamic = "force-dynamic";

function getISTHour(now: Date = new Date()): number {
  const istTotalMinutes =
    ((now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % (24 * 60) + 24 * 60) % (24 * 60);
  return Math.floor(istTotalMinutes / 60);
}

async function fetchWeatherSilent(lat: number, lng: number): Promise<{
  tempC: number | null;
  isRainy: boolean;
  label: string | null;
}> {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,weather_code`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    if (!res.ok) return { tempC: null, isRainy: false, label: null };
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const tempC =
      typeof data.current?.temperature_2m === "number" ? Math.round(data.current.temperature_2m) : null;
    const code = data.current?.weather_code ?? 0;
    const isRainy = code >= 51;
    const label =
      tempC === null
        ? null
        : isRainy
          ? `${tempC}°C · Rainy`
          : tempC >= 32
            ? `${tempC}°C · Hot`
            : tempC <= 20
              ? `${tempC}°C · Cool`
              : `${tempC}°C · Pleasant`;
    return { tempC, isRainy, label };
  } catch {
    return { tempC: null, isRainy: false, label: null };
  }
}

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const db = getDb();
    const coords =
      user.lat !== null && user.lng !== null
        ? { lat: user.lat, lng: user.lng }
        : await getCityCentroid(db, user.city);

    const hour = getISTHour();
    const weather = await fetchWeatherSilent(coords.lat, coords.lng);

    let timeSlot = "Evening bites";
    let query: string | undefined;
    let minSpice: number | undefined;
    let maxSpice: number | undefined;

    if (hour >= 6 && hour < 11) {
      timeSlot = "Morning breakfast";
      query = "dosa";
    } else if (hour >= 11 && hour < 16) {
      timeSlot = "Lunch picks";
      query = "lunch";
    } else if (hour >= 16 && hour < 19) {
      timeSlot = "Evening snack time";
    } else if (hour >= 19 && hour < 23) {
      timeSlot = "Dinner favourites";
      query = "dinner";
    } else {
      timeSlot = "Late-night cravings";
      minSpice = 3;
    }

    if (weather.isRainy) {
      minSpice = 3;
      timeSlot = `Rainy day comfort (${weather.label ?? "wet outside"})`;
    } else if (weather.tempC !== null && weather.tempC >= 33) {
      maxSpice = 2;
      query = undefined;
    }

    // All suggestions pass through searchRestaurants -> guaranteed safe for user's diet, allergens, city, and open status
    const res = await searchRestaurants(user, {
      query,
      min_spice: minSpice,
      max_spice: maxSpice,
      max_price: user.defaultBudget ?? undefined,
      limit: 3,
    });

    const suggestions = res.restaurants
      .flatMap((r) =>
        r.dishes.slice(0, 1).map((d) => ({
          dish_id: d.id,
          dish_name: d.name,
          restaurant_name: r.name,
          price: d.price,
          eta_minutes: d.eta_minutes,
          spice_level: d.spice_level,
          prompt: `Order ${d.name} (${d.id}) from ${r.name}`,
        })),
      )
      .slice(0, 3);

    return NextResponse.json({
      context: {
        city: user.city,
        ist_hour: hour,
        label: timeSlot,
        weather: weather.label,
      },
      suggestions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
