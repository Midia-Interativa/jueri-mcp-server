const { randomUUID, createHash, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");
const express = require("express");
const { createMcpHandler, McpServer } = require("@modelcontextprotocol/server");
const { toNodeHandler } = require("@modelcontextprotocol/node");
const { readConfig } = require("./config");
const { createJueriClient } = require("./jueri-client");
const { registerIntegrationTools, selectIntegrationEndpoints } = require("./integration-tools");
const { name, version } = require("./package.json");

function log(event, fields = {}) {
  process.stderr.write(JSON.stringify({ timestamp: new Date().toISOString(), event, ...fields }) + "\n");
}

function digest(value) {
  return createHash("sha256").update(value).digest();
}

function rpcError(res, status, message) {
  return res.status(status).json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } });
}

function createApp(config, logger = log) {
  const app = express();
  const api = createJueriClient(config);
  const enabledEndpoints = selectIntegrationEndpoints(config);
  const maxRequestBodySize = (enabledEndpoints.some(endpoint => endpoint.upload) ? 35 : 1) * 1024 * 1024;
  const handler = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name, version }, { capabilities: { tools: {} } });
    const requestId = requestInfo?.headers.get("x-request-id");
    const requestLog = (event, fields) => logger(event, { requestId, ...fields });
    registerIntegrationTools(server, api, requestLog, enabledEndpoints, requestInfo?.signal);
    return server;
  }, {
    legacy: config.protocolMode === "modern" ? "reject" : "stateless",
    maxSubscriptions: 0,
    maxRequestBodySize,
    onerror: () => logger("mcp_handler_error"),
    logger: { warn: () => logger("mcp_sdk_warning"), error: () => logger("mcp_sdk_error") },
  });
  const nodeHandler = toNodeHandler(handler, { maxRequestBodySize, onerror: () => logger("mcp_adapter_error") });
  const expectedAuth = digest(`Bearer ${config.sharedSecret}`);
  let ready = true;
  let activeRequests = 0;
  app.disable("x-powered-by");

  app.get(["/", "/healthz"], (_req, res) => res.json({ status: "ok", service: name }));
  app.get("/readyz", (_req, res) => res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "draining" }));

  app.use("/mcp", (req, res, next) => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    res.locals.requestId = requestId;
    res.set({ "Cache-Control": "no-store", "X-Request-Id": requestId });
    res.once("finish", () => {
      logger("mcp_request", { requestId, method: req.method, status: res.statusCode, durationMs: Date.now() - startedAt });
    });

    const origin = req.get("origin");
    if (origin !== undefined && !config.allowedOrigins.has(origin)) return rpcError(res, 403, "Origin not allowed");
    if (!timingSafeEqual(digest(req.get("authorization") ?? ""), expectedAuth)) {
      res.set("WWW-Authenticate", "Bearer");
      return rpcError(res, 401, "Unauthorized");
    }
    if (!ready || activeRequests >= config.maxActiveRequests) {
      res.set("Retry-After", "1");
      return rpcError(res, 503, "Service unavailable");
    }
    next();
  });

  app.post("/mcp", (req, res, next) => {
    if (!req.is("application/json")) return rpcError(res, 415, "Content-Type must be application/json");

    activeRequests++;
    res.once("close", () => { activeRequests--; });
    next();
  }, express.json({ limit: maxRequestBodySize, inflate: false }), async (req, res) => {
    if (!req.body || Array.isArray(req.body) || typeof req.body !== "object") {
      return rpcError(res, 400, "Expected one JSON-RPC message");
    }
    req.headers["x-request-id"] = res.locals.requestId;
    await nodeHandler(req, res, req.body);
  });

  app.all("/mcp", (_req, res) => {
    res.set("Allow", "POST");
    return rpcError(res, 405, "Method not allowed");
  });

  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.too.large") return rpcError(res, 413, "Request too large");
    if (error.type === "entity.parse.failed") return rpcError(res, 400, "Invalid JSON");
    if (error.status === 415) return rpcError(res, 415, "Unsupported body encoding");
    logger("mcp_internal_error", { requestId: res.locals.requestId });
    return rpcError(res, 500, "Internal server error");
  });

  return { app, drain: () => { ready = false; }, close: () => handler.close() };
}

function start(config) {
  const { app, drain, close } = createApp(config);
  const http = createServer({ headersTimeout: 10000, requestTimeout: 60000, keepAliveTimeout: 5000 }, app);
  http.on("error", error => {
    log("http_server_error", { code: error.code });
    process.exitCode = 1;
  });
  http.listen(config.port, config.host, () => log("listening", { host: config.host, port: config.port }));

  let stopping = false;
  function stop(signal) {
    if (stopping) return;
    stopping = true;
    drain();
    log("shutting_down", { signal });

    const timeout = setTimeout(() => http.closeAllConnections(), 30000);
    timeout.unref();
    http.close(() => {
      clearTimeout(timeout);
      close().catch(() => log("mcp_close_failed"));
    });
  }

  process.once("SIGTERM", () => stop("SIGTERM"));
  process.once("SIGINT", () => stop("SIGINT"));
}

if (require.main === module) {
  try {
    start(readConfig());
  } catch (error) {
    log("startup_failed", { reason: error.message });
    process.exitCode = 1;
  }
}

module.exports = { createApp };
