const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const test = require("node:test");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { endpoints, toolName } = require("./integration-tools");
const { version } = require("./package.json");
const { readConfig } = require("./config");
const { createApp } = require("./server");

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

test("MCP exposes the integration catalog and relays authorized requests to company 1", async t => {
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
    MCP_SHARED_SECRET: "mock-mcp-secret",
  });
  const logs = [];
  const { app, drain } = createApp(config, (event, fields) => logs.push({ event, ...fields }));
  const base = await listen(http.createServer(app), t);
  const url = new URL("/mcp", base);
  const headers = { Authorization: "Bearer mock-mcp-secret", "Content-Type": "application/json" };
  const rejected = await fetch(url, { method: "POST" });
  assert.equal(rejected.status, 401);
  assert.equal((await fetch(url, { method: "POST", headers: { ...headers, Origin: "https://other.example" } })).status, 403);
  assert.equal((await fetch(url, { method: "POST", headers, body: "{broken" })).status, 400);
  assert.equal((await fetch(url, { method: "GET", headers })).status, 405);
  assert.equal((await fetch(`${base}/readyz`)).status, 200);

  const client = new Client({ name: "mock-client", version });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer mock-mcp-secret" } },
  }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, endpoints.length);
  const actual = new Set(tools.map(tool => tool.name));
  assert.equal(actual.size, endpoints.length);
  for (const name of legacyTools) assert(actual.has(name), name);
  for (const name of [
    "get_cliente_sistema", "get_garantia", "post_jueripay_cobranca",
    "put_pedido_id_pre_baixa", "get_ticket", "put_usuario_id",
    "post_jueriapp_auth", "get_nota_fiscal_id_download_xml",
  ]) assert(!actual.has(name), name);
  assert.equal(tools.find(tool => tool.name === "get_financeiro_contas_pagar").annotations.readOnlyHint, true);
  for (const route of endpoints.filter(route => route.method !== "GET")) {
    const tool = tools.find(tool => tool.name === toolName(route.method, route.path));
    assert(tool?.inputSchema.required.includes("confirmar"), route.path);
  }

  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await call("post_pedido", { dados: { id: 42 } })).isError, true);
  assert.equal((await call("buscar_peca", { id: "invalid" })).isError, true);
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

  const failure = await call("buscar_peca", { id: 999 });
  assert.equal(failure.isError, true);
  assert.match(failure.content[0].text, /rejeitou os dados/);
  assert.doesNotMatch(failure.content[0].text, /sensitive upstream data|mock-jueri-token/);
  assert.doesNotMatch(JSON.stringify(logs), /mock-mcp-secret|mock-jueri-token|sensitive upstream data/);
  drain();
  assert.equal((await fetch(`${base}/readyz`)).status, 503);
  assert.equal((await fetch(url, { method: "POST", headers })).status, 503);
});

test("startup validates credentials, tenant, upstream URL and allowed origins", () => {
  const env = { JUERI_TOKEN: "token", MCP_SHARED_SECRET: "secret" };
  assert.throws(() => readConfig({}), /JUERI_TOKEN e MCP_SHARED_SECRET/);
  assert.throws(() => readConfig({ ...env, MCP_SHARED_SECRET: "token" }), /diferente/);
  assert.throws(() => readConfig({ ...env, JUERI_CLIENTE_SISTEMA: "0" }), /JUERI_CLIENTE_SISTEMA/);
  assert.throws(() => readConfig({ ...env, JUERI_BASE_URL: "http://jueri.example" }), /HTTPS/);
  assert.throws(() => readConfig({ ...env, MCP_ALLOWED_ORIGINS: "https://mcp.example/path" }), /sem caminhos/);
  const config = readConfig({
    ...env, JUERI_BASE_URL: "https://api.example/sis///", JUERI_CLIENTE_SISTEMA: "42",
    MCP_ALLOWED_ORIGINS: "https://mcp.example, http://localhost:3000",
  });
  assert.equal(config.apiBaseUrl, "https://api.example/sis/api/v1/42");
  assert.deepEqual([...config.allowedOrigins], ["https://mcp.example", "http://localhost:3000"]);
});

test("bounds concurrent work and cancels an upstream call at its deadline", async t => {
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  const upstream = http.createServer(() => requestStarted());
  const config = readConfig({
    JUERI_BASE_URL: await listen(upstream, t),
    JUERI_TOKEN: "mock-jueri-token",
    MCP_SHARED_SECRET: "mock-mcp-secret",
    MCP_ALLOWED_ORIGINS: "https://connector.example",
    JUERI_TIMEOUT_MS: "1000",
    MCP_MAX_ACTIVE_REQUESTS: "1",
  });
  const { app } = createApp(config, () => {});
  const url = new URL("/mcp", await listen(http.createServer(app), t));
  const headers = { Authorization: "Bearer mock-mcp-secret", Origin: "https://connector.example" };
  const client = new Client({ name: "mock-client", version });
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
  assert.equal((await client.listTools()).tools.length, endpoints.length);
});
