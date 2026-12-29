import { FlowXBridge } from "./bridge.ts";
import { handleMessage, type BridgeLike } from "./mcp.ts";

export { FlowXBridge };

export interface Env {
  BRIDGE: DurableObjectNamespace<FlowXBridge>;
  /** secret: wrangler secret put FLOWX_TOKEN */
  FLOWX_TOKEN: string;
}

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

async function sha256(s: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
}

/** Constant-time comparison (both sides are hashed first so lengths do not leak). */
async function tokenMatches(given: string | null | undefined, expected: string): Promise<boolean> {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function bearer(request: Request): string | null {
  const h = request.headers.get("Authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (!env.FLOWX_TOKEN) {
      return new Response("FLOWX_TOKEN secret is not set. Run: npx wrangler secret put FLOWX_TOKEN", { status: 500 });
    }

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (path === "/") return new Response("flowx-mcp is running. MCP endpoint: /mcp\n", { headers: { "Content-Type": "text/plain" } });

    const stub = env.BRIDGE.get(env.BRIDGE.idFromName("flowx"));

    // The phone connects here (WebSocket). OkHttp sends the token in the Authorization header.
    if (path === "/bridge") {
      if (!(await tokenMatches(bearer(request), env.FLOWX_TOKEN))) return new Response("Unauthorized", { status: 401 });
      return stub.fetch(request);
    }

    // MCP endpoint. Token via "Authorization: Bearer <token>" or as the last path segment (/mcp/<token>)
    // for clients that cannot set headers (for example the Claude.ai custom connector form).
    if (path === "/mcp" || path.startsWith("/mcp/")) {
      const pathToken = path.length > 5 ? decodeURIComponent(path.slice(5)) : null;
      const authed = (await tokenMatches(bearer(request), env.FLOWX_TOKEN)) || (await tokenMatches(pathToken, env.FLOWX_TOKEN));
      if (!authed) return new Response("Unauthorized", { status: 401, headers: CORS });
      if (request.method !== "POST") {
        return new Response("Only POST is supported (no SSE stream).", { status: 405, headers: { Allow: "POST, OPTIONS", ...CORS } });
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
      }

      const bridge: BridgeLike = { call: (cmd, args, timeoutMs) => stub.call(cmd, args, timeoutMs) };

      if (Array.isArray(body)) {
        if (body.length === 0) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Empty batch" } }, 400);
        const out = (await Promise.all(body.map((m) => handleMessage(m, bridge)))).filter((r) => r !== null);
        return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
      }
      const out = await handleMessage(body, bridge);
      return out === null ? new Response(null, { status: 202, headers: CORS }) : json(out);
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
