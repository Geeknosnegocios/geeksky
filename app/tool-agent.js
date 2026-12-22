// What agents that bring their own loop have in common. Each one is the maker's
// own program, unmodified, and calls one MCP tool, "desktop", served from here.
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");

// A loopback MCP server with one tool. Only a caller with this launch's token
// can use it, and a web page can't: it can't add the header without a
// preflight, which is refused.
class ToolServer {
  constructor(tool, call) {
    Object.assign(this, { tool, call });
    this.token = randomBytes(32).toString("base64url");
    this.http = createServer((req, res) => this.serve(req, res));
    // Someone may take a while to answer a review.
    this.http.requestTimeout = 0;
  }
  async listen() {
    await new Promise((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(0, "127.0.0.1", resolve);
    });
    this.http.unref();
    return {
      type: "http",
      name: "geeksky",
      url: `http://127.0.0.1:${this.http.address().port}/mcp`,
      headers: [{ name: "Authorization", value: "Bearer " + this.token }],
    };
  }
  allowed(req) {
    const given = Buffer.from(req.headers.authorization || "");
    const wanted = Buffer.from("Bearer " + this.token);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }
  async serve(req, res) {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(body && JSON.stringify(body));
    };
    if (!this.allowed(req)) return reply(401);
    if (req.method !== "POST") return reply(405);
    let msg;
    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1e6) return reply(413);
      }
      msg = JSON.parse(body);
    } catch {
      return reply(400);
    }
    if (msg?.id == null) return reply(202);
    const answer = (result) =>
      reply(200, { jsonrpc: "2.0", id: msg.id, result });
    if (msg.method === "initialize")
      return answer({
        protocolVersion: msg.params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "geeksky", version: "1.0.0" },
      });
    if (msg.method === "ping") return answer({});
    if (msg.method === "tools/list")
      return answer({
        tools: [
          {
            name: this.tool.name,
            description: this.tool.description,
            inputSchema: this.tool.parameters,
          },
        ],
      });
    if (msg.method === "tools/call")
      return answer(await this.call(msg.params?.name, msg.params?.arguments));
    reply(200, {
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Unsupported request" },
    });
  }
  close() {
    this.http.close();
    this.http.closeAllConnections();
  }
}

// Controls arrive as text with each picture. Their centers are enough to act.
const plain = (text) =>
  text.replace(
    / For a clear match in this image prefer click_control[\s\S]*?Never guess or reuse a ref\./,
    " Click a control at its center x and y.",
  );

const content = (items = []) =>
  items.map((item) => {
    if (item.type !== "inputImage")
      return { type: "text", text: plain(item.text) };
    const [, mimeType, data] = /^data:([^;]+);base64,(.*)$/s.exec(
      item.imageUrl,
    );
    return { type: "image", mimeType, data };
  });

class ToolAgent {
  constructor() {
    this.calls = new Map();
    this.seq = 0;
  }
  serve(tool) {
    this.tools = new ToolServer(
      tool,
      (name, args) =>
        new Promise((resolve) => {
          const id = "call-" + ++this.seq;
          const refuse = (text) =>
            resolve({ isError: true, content: [{ type: "text", text }] });
          if (!this.turnId) return refuse("Stopped by the user.");
          this.calls.set(id, { resolve, refuse });
          this.emit("item/tool/call", { tool: name, arguments: args }, id);
        }),
    );
    return this.tools.listen();
  }
  emit(method, params, id) {
    if (this.turnId && !this.closed)
      this.onEvent?.({
        id,
        method,
        params: { threadId: this.sessionId, turnId: this.turnId, ...params },
      });
  }
  send({ id, result }) {
    const call = this.calls.get(id);
    this.calls.delete(id);
    call?.resolve({
      isError: !result.success,
      content: content(result.contentItems),
    });
  }
  refuseCalls() {
    this.turnId = null;
    for (const call of this.calls.values()) call.refuse("Stopped by the user.");
    this.calls.clear();
  }
}
module.exports = { ToolServer, ToolAgent, content, plain };
