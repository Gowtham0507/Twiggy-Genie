import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { chats } from "@/server/db/schema";
import { ensureChat } from "@/agent/genie";
import { handleApiError } from "@/server/http";

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const db = getDb();
    const rows = await db
      .select({
        id: chats.id,
        title: chats.title,
        state: chats.state,
        updatedAt: chats.updatedAt,
        createdAt: chats.createdAt,
      })
      .from(chats)
      .where(and(eq(chats.userId, user.id)))
      .orderBy(desc(chats.updatedAt))
      .limit(20);

    return NextResponse.json({
      chats: rows.map((r) => ({
        id: r.id,
        title: r.title,
        has_pending_preview: Boolean(r.state?.pendingPreview),
        updated_at: r.updatedAt.toISOString(),
        created_at: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const chatId = await ensureChat(user.id);
    return NextResponse.json({ id: chatId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
