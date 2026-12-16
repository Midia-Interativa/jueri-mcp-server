const { z } = require("zod");

module.exports = (idInput) => ({
  "/produto": {
    name: "listar_pecas",
    title: "Listar pecas (produtos)",
    description:
      "Lista as pecas/produtos cadastrados no Jueri. Suporta busca por " +
      "codigo de barras, descricao ou referencia, e filtros por status, " +
      "categoria, subcategoria e datas de criacao/alteracao.",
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
  "/produto/categoria": {
    name: "listar_categorias_pecas",
    title: "Listar categorias de pecas (produtos)",
    description:
      "Lista as categorias de pecas/produtos cadastradas no Jueri (ex: Anel, Brinco, Colar), " +
      "retornando id e nome de cada uma. Use para traduzir o fk_categoria_id de uma peca em um nome legivel.",
    inputSchema: {},
  },
  "/produto/{id}": {
    name: "buscar_peca",
    title: "Buscar peca (produto) por ID",
    description: "Retorna os detalhes completos de uma peca/produto especifico pelo ID.",
    inputSchema: {
      id: idInput.describe("ID do produto no Jueri"),
    },
  },
  "/revendedor": {
    name: "listar_consultoras",
    title: "Listar consultoras (revendedores)",
    description:
      "Lista as consultoras/revendedoras cadastradas no Jueri, com filtro " +
      "por status e por datas de alteracao.",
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
  "/revendedor/{id}": {
    name: "buscar_consultora",
    title: "Buscar consultora (revendedor) por ID",
    description:
      "Retorna os detalhes completos de uma consultora/revendedora especifica " +
      "(dados pessoais, endereco, contatos, nivel, status).",
    inputSchema: {
      id: idInput.describe("ID do revendedor no Jueri"),
    },
  },
  "/revendedor/nivel": {
    name: "listar_niveis_consultora",
    title: "Listar niveis de revendedor",
    description:
      "Lista os niveis configurados para consultoras/revendedoras (ex: Ouro, " +
      "Prata), com meta mensal, comissao e regras de pontuacao.",
    inputSchema: {},
  },
  "/cliente": {
    name: "listar_clientes",
    title: "Listar clientes",
    description:
      "Lista os clientes cadastrados no Jueri. Busca por nome, nome fantasia, " +
      "razao social, CPF ou CNPJ; filtra por status, tipo (fisico/juridico) e " +
      "datas de alteracao.",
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
  "/cliente/{id}": {
    name: "buscar_cliente",
    title: "Buscar cliente por ID",
    description: "Retorna os detalhes completos de um cliente especifico pelo ID.",
    inputSchema: {
      id: idInput.describe("ID do cliente no Jueri"),
    },
  },
  "/pedido": {
    name: "listar_pedidos",
    title: "Listar pedidos",
    description:
      "Lista os pedidos cadastrados no Jueri. Busca por numero do pedido, " +
      "nome, nome fantasia ou razao social; filtra por codigo, status e " +
      "datas de criacao/alteracao.",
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
  "/pedido/{id}": {
    name: "buscar_pedido",
    title: "Buscar pedido por ID",
    description:
      "Retorna os detalhes completos de um pedido especifico (itens, valores, " +
      "comissao, status, datas).",
    inputSchema: {
      id: idInput.describe("ID do pedido no Jueri"),
    },
  },
});
