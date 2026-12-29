// Minimal MCP server (Streamable HTTP, stateless, JSON responses only).
// No Cloudflare imports here on purpose, so it can be unit-tested in plain Node.

import { INSTRUCTIONS, TOOLS } from "./tools.ts";

export interface BridgeLike {
  call(cmd: string, args: unknown, timeoutMs?: number): Promise<unknown>;
}

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "flowx-mcp", version: "0.1.0" };

type RpcId = string | number | null;
interface RpcMessage {
  jsonrpc?: string;
  id?: RpcId;
  method?: string;
  params?: any;
}

const ok = (id: RpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: RpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function textContent(value: unknown) {
  return { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) };
}

function formatResult(result: unknown) {
  if (isRecord(result) && typeof result.image_base64 === "string") {
    const { image_base64, mime, ...meta } = result as Record<string, unknown> & { image_base64: string; mime?: string };
    return {
      content: [
        { type: "image", data: image_base64, mimeType: typeof mime === "string" ? mime : "image/jpeg" },
        textContent(meta),
      ],
      isError: false,
    };
  }
  return { content: [textContent(result ?? { ok: true })], isError: false };
}

/** Returns the JSON-RPC response, or null for notifications / responses (nothing to send back). */
export async function handleMessage(msg: unknown, bridge: BridgeLike): Promise<unknown | null> {
  if (!isRecord(msg)) return fail(null, -32600, "Invalid Request");
  const m = msg as RpcMessage;
  const hasId = m.id !== undefined && m.id !== null;
  if (typeof m.method !== "string") {
    // a response object from the client: ignore
    return hasId ? null : fail(null, -32600, "Invalid Request");
  }
  if (!hasId) return null; // notification (e.g. notifications/initialized)
  const id = m.id as RpcId;

  switch (m.method) {
    case "initialize": {
      const asked = isRecord(m.params) ? m.params.protocolVersion : undefined;
      const version = typeof asked === "string" && SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0];
      return ok(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: t.readOnly === true },
        })),
      });
    case "tools/call": {
      const p = m.params;
      if (!isRecord(p) || typeof p.name !== "string") return fail(id, -32602, "tools/call needs params.name");
      const tool = TOOLS.find((t) => t.name === p.name);
      if (!tool) return fail(id, -32602, `Unknown tool: ${p.name}`);
      const args = p.arguments === undefined ? {} : p.arguments;
      if (!isRecord(args)) return fail(id, -32602, "params.arguments must be an object");
      try {
        const result = await bridge.call(tool.cmd ?? tool.name, args, tool.timeoutMs);
        return ok(id, formatResult(result));
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return ok(id, { content: [textContent(message)], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${m.method}`);
  }
}
