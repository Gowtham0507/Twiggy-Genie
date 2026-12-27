import { requireUser } from "@/server/auth";
import { getOrder } from "@/server/domain/service";
import { handleApiError } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(req);
    const { id } = await context.params;

    // Verify ownership up front before opening the stream
    const initial = await getOrder(user, id);

    const encoder = new TextEncoder();
    const lastSentStatusRef = { current: "" };
    const terminal = (s: string) => s === "DELIVERED" || s === "CANCELLED";

    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`id: ${Date.now()}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        };

        // Reconnect-friendly: send full snapshot immediately
        sendEvent("status", initial);
        lastSentStatusRef.current = initial.status;

        if (terminal(initial.status)) {
          controller.close();
          return;
        }

        const interval = setInterval(async () => {
          if (req.signal.aborted) {
            clearInterval(interval);
            controller.close();
            return;
          }
          try {
            const snap = await getOrder(user, id);
            if (snap.status !== lastSentStatusRef.current) {
              lastSentStatusRef.current = snap.status;
              sendEvent("status", snap);
            } else {
              controller.enqueue(encoder.encode(": keep-alive\n\n"));
            }
            if (terminal(snap.status)) {
              clearInterval(interval);
              controller.close();
            }
          } catch {
            clearInterval(interval);
            controller.close();
          }
        }, 3000);

        req.signal.addEventListener("abort", () => {
          clearInterval(interval);
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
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
