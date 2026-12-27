import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { runTurn } from "@/agent/genie";
import { checkRateLimit, requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { chats } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { handleApiError } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MessageSchema = z.object({
  message: z.string().min(1).max(1000),
  confirm_click: z.boolean().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;

    // Protect LLM quota: 25 chat turns per minute per user
    await checkRateLimit(`chat:user:${user.id}`, 25, 60);

    const body = MessageSchema.parse(await req.json());
    const db = getDb();

    const [chat] = await db
      .select({ id: chats.id, title: chats.title })
      .from(chats)
      .where(and(eq(chats.id, id), eq(chats.userId, user.id)))
      .limit(1);

    if (!chat) {
      throw new DomainError("NOT_FOUND", "Chat not found.", "Start a new chat.", 404);
    }

    if (chat.title === "Genie Order Chat" || chat.title === "New chat") {
      const nextTitle = body.message.trim().slice(0, 48);
      if (nextTitle) {
        await db.update(chats).set({ title: nextTitle }).where(eq(chats.id, chat.id));
      }
    }

    const reqOrigin = new URL(req.url).origin;
    const mcpBaseUrl = process.env.APP_BASE_URL || reqOrigin;

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        try {
          for await (const ev of runTurn(user.id, chat.id, body.message, {
            mcpBaseUrl,
            confirmClick: body.confirm_click,
          })) {
            send(ev);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Unexpected agent error";
          const isQuota = /\b429\b|quota|rate.?limit|resource_exhausted/i.test(msg);
          send({
            type: "error",
            code: isQuota ? "QUOTA_EXCEEDED" : "AGENT_ERROR",
            message: isQuota
              ? "LLM quota is temporarily busy. Please wait a few seconds and retry."
              : msg,
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
