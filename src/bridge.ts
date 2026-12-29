import { DurableObject } from "cloudflare:workers";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Hello {
  app: string;
  version: string;
  since: number;
}

const OPEN = 1; // WebSocket.OPEN

/**
 * One instance (named "flowx") per Worker. The Android app connects here over a WebSocket
 * (phones are behind NAT, so the app dials out). MCP tool calls arrive as RPC `call()` and are
 * forwarded to the app as {id, cmd, args}; the app answers with {id, ok, result|error}.
 */
export class FlowXBridge extends DurableObject {
  private pending = new Map<string, Pending>();

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    // Only one phone at a time: a new connection replaces the old one.
    for (const old of this.ctx.getWebSockets()) {
      try {
        old.close(1012, "replaced by a newer connection");
      } catch {
        /* already closed */
      }
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ app: "unknown", version: "?", since: Date.now() } satisfies Hello);
    return new Response(null, { status: 101, webSocket: client });
  }

  private active(): WebSocket | undefined {
    return this.ctx.getWebSockets().find((w) => w.readyState === OPEN);
  }

  /** Connection info for diagnostics. */
  async status(): Promise<{ connected: boolean; hello?: Hello }> {
    const ws = this.active();
    if (!ws) return { connected: false };
    return { connected: true, hello: ws.deserializeAttachment() as Hello };
  }

  /** Send one command to the app and wait for its answer. Rejects on timeout or app error. */
  async call(cmd: string, args: unknown, timeoutMs = 15000): Promise<unknown> {
    const ws = this.active();
    if (!ws) {
      throw new Error(
        "The FlowX app is not connected. Open FlowX on the phone, open a project, and make sure Remote control is enabled (long-press the project title in the editor).",
      );
    }
    const id = crypto.randomUUID();
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The app did not answer '${cmd}' within ${timeoutMs} ms (is FlowX in the foreground with the editor open?).`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({ id, cmd, args }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string") return;
    let msg: any;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    if (msg && msg.hello === true) {
      const prev = ws.deserializeAttachment() as Hello | null;
      ws.serializeAttachment({
        app: String(msg.app ?? "unknown"),
        version: String(msg.version ?? "?"),
        since: prev?.since ?? Date.now(),
      } satisfies Hello);
      return;
    }
    const id = msg && typeof msg.id === "string" ? msg.id : undefined;
    if (!id) return;
    const p = this.pending.get(id);
    if (!p) return; // late answer after a timeout
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (msg.ok === true) p.resolve(msg.result ?? {});
    else p.reject(new Error(typeof msg.error === "string" ? msg.error : "The app reported an unspecified error"));
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
    this.failAllIfNoApp(ws);
  }

  webSocketError(ws: WebSocket): void {
    this.failAllIfNoApp(ws);
  }

  private failAllIfNoApp(closing: WebSocket): void {
    const stillThere = this.ctx.getWebSockets().some((w) => w !== closing && w.readyState === OPEN);
    if (stillThere) return;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("The FlowX app disconnected before answering."));
      this.pending.delete(id);
    }
  }
}
