const assert = require("node:assert/strict");
const { once } = require("node:events");
const http = require("node:http");
const test = require("node:test");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { endpoints, toolName } = require("./integration-tools");
const { version } = require("./package.json");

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
    } else {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: 42 }));
    }
  });

  process.env.JUERI_BASE_URL = await listen(fakeJueri, t);
  process.env.JUERI_TOKEN = "mock-jueri-token";
  process.env.MCP_SHARED_SECRET = "mock-mcp-secret";
  delete process.env.JUERI_CLIENTE_SISTEMA;
  const url = new URL("/mcp", await listen(http.createServer(require("./server")), t));
  const rejected = await fetch(url, { method: "POST" });
  assert.equal(rejected.status, 401);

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
});

test("MCP rejects requests when the shared secret is missing", async t => {
  delete process.env.MCP_SHARED_SECRET;
  const path = require.resolve("./server");
  delete require.cache[path];
  const url = await listen(http.createServer(require(path)), t);
  const response = await fetch(`${url}/mcp`, { method: "POST" });
  assert.equal(response.status, 503);
});
