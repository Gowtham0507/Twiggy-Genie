import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { chatMessages, chats } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { handleApiError } from "@/server/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;
    const db = getDb();

    const [chat] = await db
      .select({
        id: chats.id,
        title: chats.title,
        state: chats.state,
        updatedAt: chats.updatedAt,
      })
      .from(chats)
      .where(and(eq(chats.id, id), eq(chats.userId, user.id)))
      .limit(1);

    if (!chat) {
      throw new DomainError("NOT_FOUND", "Chat not found.", "Start a new chat.", 404);
    }

    const messages = await db
      .select({
        id: chatMessages.id,
        role: chatMessages.role,
        content: chatMessages.content,
        toolTrace: chatMessages.toolTrace,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .where(eq(chatMessages.chatId, chat.id))
      .orderBy(asc(chatMessages.createdAt));

    return NextResponse.json({
      id: chat.id,
      title: chat.title,
      state: chat.state ?? {},
      updated_at: chat.updatedAt.toISOString(),
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        tool_trace: m.toolTrace ?? [],
        created_at: m.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
