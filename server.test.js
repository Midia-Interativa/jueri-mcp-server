const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const test = require("node:test");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { endpoints } = require("./integration-tools");
const { version } = require("./package.json");
const { readConfig } = require("./config");
const { createApp } = require("./server");

const connectorSecret = "test-only-mcp-secret-with-32-characters";
const authHeader = `Bearer ${connectorSecret}`;
const readEndpoints = endpoints.filter(route => route.method === "GET");
const allowedWrites = ["post_pedido", "post_produto_id_fotos_adicionais", "delete_produto_id"];

async function listen(server, t) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

const legacyTools = [
  "listar_pecas", "buscar_peca", "listar_categorias_pecas", "listar_consultoras",
  "buscar_consultora", "listar_niveis_consultora", "listar_clientes", "buscar_cliente",
  "listar_pedidos", "buscar_pedido",
];

async function verifyIntegration(t, era) {
  const requests = [];
  const fakeJueri = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({
      method: req.method, url: req.url, auth: req.headers.authorization,
      contentType: req.headers["content-type"], body: Buffer.concat(chunks).toString(),
    });
    if (req.url.endsWith("/pdf/promissoria")) {
      res.writeHead(200, { "Content-Type": "application/pdf" });
      res.end("fake-pdf");
    } else if (req.url.endsWith("/webhook/42") || req.url.endsWith("/webhook")) {
      const webhook = { id: 42, nome: "Teste", chave: "test-signing-key", url: "https://mock.example/restricted" };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(req.url.endsWith("/42") ? webhook : { data: [webhook], total: 1 }));
    } else if (req.url.endsWith("/produto/997")) {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>unexpected upstream content</html>");
    } else if (req.url.endsWith("/produto/998")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{malformed upstream content");
    } else if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
    } else if (req.url.endsWith("/produto/999")) {
      res.writeHead(422, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "sensitive upstream data", token: "mock-jueri-token" }));
    } else {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: 42 }));
    }
  });

  const config = readConfig({
    JUERI_BASE_URL: await listen(fakeJueri, t),
    JUERI_TOKEN: "mock-jueri-token",
    MCP_SHARED_SECRET: connectorSecret,
    MCP_WRITE_TOOLS: allowedWrites.join(","),
  });
  const logs = [];
  const { app, drain } = createApp(config, (event, fields) => logs.push({ event, ...fields }));
  const base = await listen(http.createServer(app), t);
  const url = new URL("/mcp", base);
  const headers = { Authorization: authHeader, "Content-Type": "application/json" };
  const rejected = await fetch(url, { method: "POST" });
  assert.equal(rejected.status, 401);
  assert.equal((await fetch(url, {
    method: "POST", headers: { ...headers, Authorization: "Bearer mock-jueri-token" },
  })).status, 401);
  assert.equal((await fetch(url, { method: "POST", headers: { ...headers, Origin: "https://other.example" } })).status, 403);
  assert.equal((await fetch(url, { method: "POST", headers, body: "{broken" })).status, 400);
  assert.equal((await fetch(url, { method: "GET", headers })).status, 405);
  assert.equal((await fetch(`${base}/readyz`)).status, 200);

  const client = new Client({ name: "mock-client", version }, {
    versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" },
  });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: authHeader } },
  }));
  assert.equal(client.getProtocolEra(), era);
  const { tools } = await client.listTools();
  assert.equal(tools.length, readEndpoints.length + allowedWrites.length);
  const actual = new Set(tools.map(tool => tool.name));
  assert.equal(actual.size, tools.length);
  for (const name of legacyTools) assert(actual.has(name), name);
  for (const name of [
    "get_cliente_sistema", "get_garantia", "post_jueripay_cobranca",
    "put_pedido_id_pre_baixa", "get_ticket", "put_usuario_id",
    "post_jueriapp_auth", "get_nota_fiscal_id_download_xml", "get_webhook_id_logs",
    "put_usuario_senha", "post_webhook", "put_webhook_id", "post_produto",
  ]) assert(!actual.has(name), name);
  assert.equal(tools.find(tool => tool.name === "get_financeiro_contas_pagar").annotations.readOnlyHint, true);
  for (const name of allowedWrites) {
    const tool = tools.find(tool => tool.name === name);
    assert(tool?.inputSchema.required.includes("confirmar"), name);
  }

  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await call("post_pedido", { dados: { id: 42 } })).isError, true);
  assert.equal((await call("buscar_peca", { id: "invalid" })).isError, true);
  await assert.rejects(call("post_produto", { confirmar: true }), /Tool post_produto not found/);
  for (const field of ["dados", "query"]) {
    const invalid = await call("post_pedido", { confirmar: true, [field]: { _method: "reserved" } });
    assert.equal(invalid.isError, true);
  }

  const batch = await fetch(url, {
    method: "POST", headers, body: JSON.stringify([{ jsonrpc: "2.0", id: 42, method: "tools/list" }]),
  });
  assert.equal(batch.status, 400);
  assert.equal(requests.length, 0);

  assert.equal((await call("get_financeiro_contas_pagar", { query: { page: 2 } })).isError, undefined);
  assert.equal((await call("post_pedido", { confirmar: true, dados: { id: 42 } })).isError, undefined);
  const pdf = await call("get_pedido_id_pdf_promissoria", { id: 42 });
  assert.equal(JSON.parse(pdf.content[0].text).base64, Buffer.from("fake-pdf").toString("base64"));
  const image = { nome: "sample.png", base64: Buffer.alloc(128 * 1024, 42).toString("base64") };
  assert.equal((await call("post_produto_id_fotos_adicionais", {
    id: 42, confirmar: true, fotos_adicionais: [image],
  })).isError, undefined);

  assert.deepEqual(requests.map(r => [r.method, r.url]), [
    ["GET", "/api/v1/1/financeiro/contas_pagar?page=2"],
    ["POST", "/api/v1/1/pedido"],
    ["GET", "/api/v1/1/pedido/42/pdf/promissoria"],
    ["POST", "/api/v1/1/produto/42/fotos-adicionais"],
  ]);
  assert(requests.every(r => r.auth === "Bearer mock-jueri-token"));
  assert.deepEqual(JSON.parse(requests[1].body), { id: 42 });
  assert.match(requests[3].contentType, /^multipart\/form-data; boundary=/);
  assert.match(requests[3].body, /name="fotos_adicionais\[\]"; filename="sample.png"/);

  for (const [id, message] of [[997, /diferente de JSON/], [998, /JSON inválido/]]) {
    const invalid = await call("buscar_peca", { id });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, message);
    assert.doesNotMatch(invalid.content[0].text, /upstream content/);
  }
  const removed = await call("delete_produto_id", { id: 42, confirmar: true });
  assert.deepEqual(JSON.parse(removed.content[0].text), { status: 204 });

  const webhook = await call("get_webhook_id", { id: 42 });
  const webhooks = await call("get_webhook", {});
  assert.deepEqual(JSON.parse(webhook.content[0].text), { id: 42, nome: "Teste" });
  assert.deepEqual(JSON.parse(webhooks.content[0].text), { data: [{ id: 42, nome: "Teste" }], total: 1 });

  const failure = await call("buscar_peca", { id: 999 });
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /rejeitou os dados/);
  assert.doesNotMatch(failure.content[0].text, /sensitive upstream data|mock-jueri-token/);
  assert(!JSON.stringify(logs).includes(connectorSecret));
  assert.doesNotMatch(JSON.stringify(logs), /mock-jueri-token|sensitive upstream data|test-signing-key|restricted/);
  drain();
  assert.equal((await fetch(`${base}/readyz`)).status, 503);
  assert.equal((await fetch(url, { method: "POST", headers })).status, 503);
}

for (const era of ["modern", "legacy"]) {
  test(`${era} MCP exposes the integration catalog and relays authorized requests to company 1`, t => verifyIntegration(t, era));
}

test("startup validates credentials, tenant, upstream URL and allowed origins", () => {
  const env = { JUERI_TOKEN: "token", MCP_SHARED_SECRET: connectorSecret };
  assert.throws(() => readConfig({}), /JUERI_TOKEN e MCP_SHARED_SECRET/);
  assert.throws(() => readConfig({ ...env, MCP_SHARED_SECRET: "token" }), /diferente/);
  assert.throws(() => readConfig({ ...env, MCP_SHARED_SECRET: "short" }), /32 caracteres/);
  for (const disallowed of ["*", "get_status", "put_usuario_senha"]) {
    assert.throws(() => createApp(readConfig({ ...env, MCP_WRITE_TOOLS: disallowed })), /desconhecida/);
  }
  assert.throws(() => readConfig({ ...env, JUERI_CLIENTE_SISTEMA: "0" }), /JUERI_CLIENTE_SISTEMA/);
  assert.throws(() => readConfig({ ...env, JUERI_BASE_URL: "http://jueri.example" }), /HTTPS/);
  assert.throws(() => readConfig({ ...env, MCP_PROTOCOL_MODE: "unknown" }), /MCP_PROTOCOL_MODE/);
  assert.throws(() => readConfig({ ...env, MCP_ALLOWED_ORIGINS: "https://mcp.example/path" }), /sem caminhos/);
  const config = readConfig({
    ...env, JUERI_BASE_URL: "https://api.example/sis///", JUERI_CLIENTE_SISTEMA: "42",
    MCP_ALLOWED_ORIGINS: "https://mcp.example, http://localhost:3000",
  });
  assert.equal(config.apiBaseUrl, "https://api.example/sis/api/v1/42");
  assert.deepEqual([...config.allowedOrigins], ["https://mcp.example", "http://localhost:3000"]);
});

test("bounds concurrent work and cancels an upstream call at its deadline", { timeout: 6000 }, async t => {
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  const upstream = http.createServer(() => requestStarted());
  const config = readConfig({
    JUERI_BASE_URL: await listen(upstream, t),
    JUERI_TOKEN: "mock-jueri-token",
    MCP_SHARED_SECRET: connectorSecret,
    MCP_ALLOWED_ORIGINS: "https://connector.example",
    JUERI_TIMEOUT_MS: "1000",
    MCP_MAX_ACTIVE_REQUESTS: "1",
    MCP_READ_TOOLS: "get_status",
  });
  const { app } = createApp(config, () => {});
  const url = new URL("/mcp", await listen(http.createServer(app), t));
  const headers = { Authorization: authHeader, Origin: "https://connector.example" };
  const client = new Client({ name: "mock-client", version }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));

  const pending = client.callTool({ name: "get_status", arguments: {} });
  await started;
  const overloaded = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(overloaded.status, 503);
  assert.equal(overloaded.headers.get("retry-after"), "1");
  const result = await pending;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /tempo limite/);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ["get_status"]);
  assert(tools.every(tool => tool.annotations.readOnlyHint));
  await assert.rejects(client.callTool({ name: "post_pedido", arguments: { confirmar: true } }), /Tool post_pedido not found/);
  await assert.rejects(client.callTool({ name: "listar_pecas", arguments: {} }), /Tool listar_pecas not found/);
});

test("July 2026 transport validates request metadata and can reject legacy handshakes", async t => {
  const config = readConfig({
    JUERI_TOKEN: "mock-jueri-token",
    MCP_SHARED_SECRET: connectorSecret,
    MCP_PROTOCOL_MODE: "modern",
  });
  const { app, close } = createApp(config, () => {});
  t.after(close);
  const url = new URL("/mcp", await listen(http.createServer(app), t));
  const headers = {
    Authorization: authHeader,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const modern = new Client({ name: "test-client", version }, { versionNegotiation: { mode: { pin: "2026-07-28" } } });
  t.after(() => modern.close());
  await modern.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  assert.equal(modern.getProtocolEra(), "modern");
  assert.equal((await modern.listTools()).tools.length, readEndpoints.length);

  const legacy = new Client({ name: "test-client", version });
  t.after(() => legacy.close());
  await assert.rejects(legacy.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } })));

  const mismatch = await fetch(url, {
    method: "POST",
    headers: { ...headers, "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "server/discover" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 42, method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
    }),
  });
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error.code, -32020);
});

test("a July 2026 client cancellation closes the upstream request", { timeout: 5000 }, async t => {
  let markStarted;
  let markClosed;
  const started = new Promise(resolve => { markStarted = resolve; });
  const closed = new Promise(resolve => { markClosed = resolve; });
  const upstream = http.createServer((_req, res) => {
    res.once("close", markClosed);
    markStarted();
  });
  const config = readConfig({
    JUERI_BASE_URL: await listen(upstream, t),
    JUERI_TOKEN: "mock-jueri-token",
    MCP_SHARED_SECRET: connectorSecret,
  });
  const { app, close } = createApp(config, () => {});
  t.after(close);
  const url = new URL("/mcp", await listen(http.createServer(app), t));
  const client = new Client({ name: "test-client", version }, {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
  });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: authHeader } },
  }));
  const controller = new AbortController();
  const outcome = client.callTool({ name: "get_status" }, { signal: controller.signal })
    .then(result => result.isError === true, () => true);
  await started;
  controller.abort();
  assert.equal(await outcome, true);
  await closed;
});
