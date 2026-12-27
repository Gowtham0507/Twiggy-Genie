import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { groupOrders, restaurants } from "@/server/db/schema";
import { createGroupOrder } from "@/server/domain/group";
import { handleApiError } from "@/server/http";

const CreateSchema = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().max(100).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const db = getDb();
    const rows = await db
      .select({
        id: groupOrders.id,
        title: groupOrders.title,
        restaurant_id: groupOrders.restaurantId,
        restaurant_name: restaurants.name,
        city: groupOrders.city,
        status: groupOrders.status,
        order_id: groupOrders.orderId,
        expires_at: groupOrders.expiresAt,
        created_at: groupOrders.createdAt,
      })
      .from(groupOrders)
      .innerJoin(restaurants, eq(restaurants.id, groupOrders.restaurantId))
      .where(eq(groupOrders.hostUserId, user.id))
      .orderBy(desc(groupOrders.createdAt))
      .limit(20);

    return NextResponse.json({
      group_orders: rows.map((r) => ({
        ...r,
        status: r.status === "OPEN" && r.expires_at.getTime() < Date.now() ? "EXPIRED" : r.status,
        expires_at: r.expires_at.toISOString(),
        created_at: r.created_at.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    await checkRateLimit(`group:create:${user.id}`, 10, 60);
    const body = CreateSchema.parse(await req.json());
    const grp = await createGroupOrder(user, body);
    const origin = new URL(req.url).origin;
    return NextResponse.json(
      {
        ...grp,
        share_url: `${origin}/group/${grp.share_token}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
