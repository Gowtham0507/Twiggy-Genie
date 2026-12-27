import { and, eq, gt, isNull, or } from "drizzle-orm";
import { loadUserProfile, type AuthenticatedUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { apiTokens } from "@/server/db/schema";
import { hashSecret } from "@/server/domain/rules";
import { mcpHandler } from "@/server/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isTrustedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  // Non-browser MCP clients (curl, CLI, server-to-server) omit Origin
  if (!origin) return true;

  const host = req.headers.get("host");
  try {
    const originUrl = new URL(origin);
    if (host && originUrl.host === host) return true;
    // Allow local dev / MCP Inspector origins
    if (
      originUrl.hostname === "localhost" ||
      originUrl.hostname === "127.0.0.1"
    ) {
      return true;
    }
    const appBase = process.env.APP_BASE_URL;
    if (appBase) {
      const baseHost = new URL(appBase).host;
      if (originUrl.host === baseHost) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function unauthorizedResponse(message: string): Response {
  return new Response(
    JSON.stringify({
      error: "unauthorized",
      message,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="twiggy-genie"',
      },
    },
  );
}

async function authenticateBearer(req: Request): Promise<{ token: string; user: AuthenticatedUser } | null> {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  const rawToken = match?.[1];
  if (!rawToken) return null;

  const db = getDb();
  const now = new Date();
  const [tokenRow] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.tokenHash, hashSecret(rawToken)),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    )
    .limit(1);

  if (!tokenRow) return null;

  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(eq(apiTokens.id, tokenRow.id));

  const user = await loadUserProfile(tokenRow.userId, "bearer");
  if (!user) return null;

  return { token: rawToken, user };
}

async function handleMcpRequest(req: Request): Promise<Response> {
  if (!isTrustedOrigin(req)) {
    return new Response(
      JSON.stringify({ error: "forbidden", message: "Untrusted Origin header" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  const authed = await authenticateBearer(req);
  if (!authed) {
    return unauthorizedResponse("Valid Authorization: Bearer <token> is required.");
  }

  return mcpHandler.fetch(req, {
    authInfo: {
      token: authed.token,
      clientId: authed.user.id,
      scopes: ["mcp"],
      extra: { user: authed.user },
    },
  });
}

export async function POST(req: Request) {
  return handleMcpRequest(req);
}

export async function GET(req: Request) {
  return handleMcpRequest(req);
}

export async function DELETE(req: Request) {
  return handleMcpRequest(req);
}

export async function OPTIONS(req: Request) {
  if (!isTrustedOrigin(req)) {
    return new Response(null, { status: 403 });
  }
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return new Response(null, { status: 204, headers });
}
