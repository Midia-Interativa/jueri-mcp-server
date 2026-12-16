const express = require("express");
const axios = require("axios");
const { z } = require("zod");
const { digits, registerIntegrationTools } = require("./integration-tools");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const {
  StreamableHTTPServerTransport,
} = require("@modelcontextprotocol/sdk/server/streamableHttp.js");

// ---------------------------------------------------------------------------
// Configuracao (via variaveis de ambiente - NUNCA hardcode o token aqui)
// ---------------------------------------------------------------------------
const JUERI_BASE_URL = process.env.JUERI_BASE_URL || "https://jueri.com.br/sis";
const JUERI_CLIENTE_SISTEMA = process.env.JUERI_CLIENTE_SISTEMA || "1";
const JUERI_TOKEN = process.env.JUERI_TOKEN; // Bearer token, gerado em Configuracoes > API
const PORT = process.env.PORT || 3000;
// Segredo do conector MCP, independente do token da API Jueri.
const MCP_SHARED_SECRET = process.env.MCP_SHARED_SECRET;

if (!/^\d+$/.test(JUERI_CLIENTE_SISTEMA)) {
  throw new Error("JUERI_CLIENTE_SISTEMA deve ser um ID numérico.");
}

if (!JUERI_TOKEN) {
  console.error(
    "[jueri-mcp] AVISO: variavel de ambiente JUERI_TOKEN nao definida. " +
      "As chamadas a API do Jueri vao falhar com 401 ate que ela seja configurada."
  );
}

const jueriApi = axios.create({
  baseURL: `${JUERI_BASE_URL}/api/v1/${JUERI_CLIENTE_SISTEMA}`,
  headers: {
    Authorization: `Bearer ${JUERI_TOKEN}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  timeout: 45000,
  maxRedirects: 0,
  maxContentLength: 10 * 1024 * 1024,
});

// Remove chaves com valor undefined antes de mandar como query params.
function cleanParams(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined && v !== null && v !== "") out[k] = v;
  }
  return out;
}

function formatError(err) {
  console.error(
    "[jueri-mcp] erro na chamada a API do Jueri:",
    "code=" + err.code,
    "message=" + err.message,
    err.response
      ? "status=" + err.response.status
      : "(sem resposta HTTP)"
  );
  if (err.response) {
    const raw = err.response.data;
    if (Buffer.isBuffer(raw)) {
      return `Jueri API respondeu ${err.response.status}: ${raw.toString("utf8", 0, 4096)}`;
    }
    return `Jueri API respondeu ${err.response.status}: ${JSON.stringify(raw)}`;
  }
  return `Erro ao chamar a API do Jueri: ${err.message}`;
}

function textResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data ?? null, null, 2) }],
  };
}

function errorResult(err) {
  return {
    content: [{ type: "text", text: formatError(err) }],
    isError: true,
  };
}

// ---------------------------------------------------------------------------
// Servidor MCP e definicao das ferramentas
// ---------------------------------------------------------------------------
function buildServer() {
  const server = new McpServer({
    name: "jueri-mcp-server",
    version: "1.0.0",
  });

  // --- PRODUTO (pecas) -----------------------------------------------------
  server.registerTool(
    "listar_pecas",
    {
      title: "Listar pecas (produtos)",
      description:
        "Lista as pecas/produtos cadastrados no Jueri. Suporta busca por " +
        "codigo de barras, descricao ou referencia, e filtros por status, " +
        "categoria, subcategoria e datas de criacao/alteracao.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe("Busca por codigo de barras, descricao ou referencia"),
        status: z
          .string()
          .optional()
          .describe("Ex: '1 - Ativo' ou '2 - Inativo'"),
        categoria_id: z.union([z.string(), z.number()]).optional(),
        subcategoria_id: z.union([z.string(), z.number()]).optional(),
        data_criacao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_criacao_final: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_final: z.string().optional().describe("YYYY-MM-DD"),
        page: z.union([z.string(), z.number()]).optional(),
        per_page: z.union([z.string(), z.number()]).optional(),
      },
    },
    async (params) => {
      try {
        const { data } = await jueriApi.get("/produto", {
          params: cleanParams(params),
        });
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "listar_categorias_pecas",
    {
      title: "Listar categorias de pecas (produtos)",
      description:
        "Lista as categorias de pecas/produtos cadastradas no Jueri (ex: Anel, Brinco, Colar), " +
        "retornando id e nome de cada uma. Use para traduzir o fk_categoria_id de uma peca em um nome legivel.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {},
    },
    async () => {
      try {
        const { data } = await jueriApi.get("/produto/categoria");
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "buscar_peca",
    {
      title: "Buscar peca (produto) por ID",
      description: "Retorna os detalhes completos de uma peca/produto especifico pelo ID.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        id: digits.describe("ID do produto no Jueri"),
      },
    },
    async ({ id }) => {
      try {
        const { data } = await jueriApi.get(`/produto/${id}`);
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- REVENDEDOR (consultoras) --------------------------------------------
  server.registerTool(
    "listar_consultoras",
    {
      title: "Listar consultoras (revendedores)",
      description:
        "Lista as consultoras/revendedoras cadastradas no Jueri, com filtro " +
        "por status e por datas de alteracao.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        status: z
          .string()
          .optional()
          .describe("Ex: '1 - Ativo' ou '2 - Inativo'"),
        data_alteracao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_final: z.string().optional().describe("YYYY-MM-DD"),
        page: z.union([z.string(), z.number()]).optional(),
        per_page: z.union([z.string(), z.number()]).optional(),
      },
    },
    async (params) => {
      try {
        const { data } = await jueriApi.get("/revendedor", {
          params: cleanParams(params),
        });
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "buscar_consultora",
    {
      title: "Buscar consultora (revendedor) por ID",
      description:
        "Retorna os detalhes completos de uma consultora/revendedora especifica " +
        "(dados pessoais, endereco, contatos, nivel, status).",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        id: digits.describe("ID do revendedor no Jueri"),
      },
    },
    async ({ id }) => {
      try {
        const { data } = await jueriApi.get(`/revendedor/${id}`);
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "listar_niveis_consultora",
    {
      title: "Listar niveis de revendedor",
      description:
        "Lista os niveis configurados para consultoras/revendedoras (ex: Ouro, " +
        "Prata), com meta mensal, comissao e regras de pontuacao.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {},
    },
    async () => {
      try {
        const { data } = await jueriApi.get("/revendedor/nivel");
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- CLIENTE --------------------------------------------------------------
  server.registerTool(
    "listar_clientes",
    {
      title: "Listar clientes",
      description:
        "Lista os clientes cadastrados no Jueri. Busca por nome, nome fantasia, " +
        "razao social, CPF ou CNPJ; filtra por status, tipo (fisico/juridico) e " +
        "datas de alteracao.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        search: z.string().optional(),
        status: z.string().optional().describe("Ex: '1 - Ativo' ou '2 - Inativo'"),
        type: z.enum(["fisico", "juridico"]).optional(),
        data_alteracao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_final: z.string().optional().describe("YYYY-MM-DD"),
        page: z.union([z.string(), z.number()]).optional(),
        per_page: z.union([z.string(), z.number()]).optional(),
      },
    },
    async (params) => {
      try {
        const { data } = await jueriApi.get("/cliente", {
          params: cleanParams(params),
        });
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "buscar_cliente",
    {
      title: "Buscar cliente por ID",
      description: "Retorna os detalhes completos de um cliente especifico pelo ID.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        id: digits.describe("ID do cliente no Jueri"),
      },
    },
    async ({ id }) => {
      try {
        const { data } = await jueriApi.get(`/cliente/${id}`);
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // --- PEDIDO -----------------------------------------------------------
  server.registerTool(
    "listar_pedidos",
    {
      title: "Listar pedidos",
      description:
        "Lista os pedidos cadastrados no Jueri. Busca por numero do pedido, " +
        "nome, nome fantasia ou razao social; filtra por codigo, status e " +
        "datas de criacao/alteracao.",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        search: z.string().optional(),
        codigo: z.union([z.string(), z.number()]).optional(),
        status: z
          .string()
          .optional()
          .describe("Ex: '1 - Aberto', '2 - Baixado', '3 - Cancelado', '4 - Perdido'"),
        data_criacao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_criacao_final: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_inicial: z.string().optional().describe("YYYY-MM-DD"),
        data_alteracao_final: z.string().optional().describe("YYYY-MM-DD"),
        page: z.union([z.string(), z.number()]).optional(),
        per_page: z.union([z.string(), z.number()]).optional(),
      },
    },
    async (params) => {
      try {
        const { data } = await jueriApi.get("/pedido", {
          params: cleanParams(params),
        });
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "buscar_pedido",
    {
      title: "Buscar pedido por ID",
      description:
        "Retorna os detalhes completos de um pedido especifico (itens, valores, " +
        "comissao, status, datas).",
      annotations: { readOnlyHint: true, destructiveHint: false },
      inputSchema: {
        id: digits.describe("ID do pedido no Jueri"),
      },
    },
    async ({ id }) => {
      try {
        const { data } = await jueriApi.get(`/pedido/${id}`);
        return textResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  registerIntegrationTools(server, jueriApi, textResult, errorResult);
  return server;
}

// ---------------------------------------------------------------------------
// Transporte HTTP (Streamable HTTP) - permite registrar como custom connector
// ---------------------------------------------------------------------------
const app = express();

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "jueri-mcp-server" });
});

function requireMcpSecret(req, res, next) {
  if (!MCP_SHARED_SECRET) {
    res.status(503).json({ error: "mcp_shared_secret_required" });
    return;
  }
  if (req.headers.authorization !== `Bearer ${MCP_SHARED_SECRET}`) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  next();
}

// Five base64-encoded 5 MB images fit within this limit.
app.post("/mcp", requireMcpSecret, express.json({ limit: "35mb" }), async (req, res) => {
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // modo stateless: cada requisicao e independente
    });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[jueri-mcp] erro ao processar requisicao MCP:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal_error" });
    }
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[jueri-mcp] servidor rodando na porta ${PORT}`);
  });
}

module.exports = app;
