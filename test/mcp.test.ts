// Runs in plain Node 22.6+: npm test   (no Cloudflare, no phone needed)
import assert from "node:assert/strict";
import { handleMessage, type BridgeLike } from "../src/mcp.ts";
import { TOOLS } from "../src/tools.ts";

const calls: Array<{ cmd: string; args: unknown; timeoutMs?: number }> = [];
let next: () => Promise<unknown> = async () => ({ hello: "world" });
const bridge: BridgeLike = {
  call: async (cmd, args, timeoutMs) => {
    calls.push({ cmd, args, timeoutMs });
    return next();
  },
};

const rpc = (method: string, params?: unknown, id: number | null = 1) => ({ jsonrpc: "2.0", id, method, params });

// initialize negotiates a supported version and falls back to the newest one
let r: any = await handleMessage(rpc("initialize", { protocolVersion: "2025-03-26" }), bridge);
assert.equal(r.result.protocolVersion, "2025-03-26");
r = await handleMessage(rpc("initialize", { protocolVersion: "1999-01-01" }), bridge);
assert.equal(r.result.protocolVersion, "2025-06-18");
assert.ok(r.result.capabilities.tools);

// notifications produce no response
assert.equal(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, bridge), null);

// tools/list exposes every tool exactly once, with object schemas
r = await handleMessage(rpc("tools/list"), bridge);
assert.equal(r.result.tools.length, TOOLS.length);
assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length, "duplicate tool names");
for (const t of r.result.tools) assert.equal(t.inputSchema.type, "object", t.name);

// tools/call forwards cmd + args and wraps the result
r = await handleMessage(rpc("tools/call", { name: "get_state", arguments: {} }), bridge);
assert.equal(r.result.isError, false);
assert.deepEqual(calls.at(-1)?.cmd, "get_state");

// capture_frame returns an image block and keeps the base64 out of the text block
next = async () => ({ mime: "image/jpeg", image_base64: "QUJD", width: 3, height: 1 });
r = await handleMessage(rpc("tools/call", { name: "capture_frame", arguments: { at_ms: 500 } }), bridge);
assert.equal(r.result.content[0].type, "image");
assert.equal(r.result.content[0].data, "QUJD");
assert.ok(!r.result.content[1].text.includes("QUJD"));
assert.equal(calls.at(-1)?.timeoutMs, 20000);

// bridge errors become tool errors, not protocol errors
next = async () => {
  throw new Error("The FlowX app is not connected.");
};
r = await handleMessage(rpc("tools/call", { name: "get_project", arguments: {} }), bridge);
assert.equal(r.result.isError, true);
assert.match(r.result.content[0].text, /not connected/);

// protocol errors
r = await handleMessage(rpc("tools/call", { name: "nope" }), bridge);
assert.equal(r.error.code, -32602);
r = await handleMessage(rpc("tools/call", { name: "get_state", arguments: [] }), bridge);
assert.equal(r.error.code, -32602);
r = await handleMessage(rpc("does/not/exist"), bridge);
assert.equal(r.error.code, -32601);

console.log(`ok: ${TOOLS.length} tools, protocol checks passed`);
