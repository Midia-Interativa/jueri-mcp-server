const { z } = require("zod");
const endpoints = require("./endpoints.json");

const digits = z.union([z.number().int().nonnegative().safe(), z.string().regex(/^\d+$/)]);
const fileInput = z.object({
  nome: z.string().regex(/^[\w.-]+$/).max(255),
  base64: z.string().max(Math.ceil((5 * 1024 * 1024) / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const jsonObject = z.record(z.unknown());

const existingTools = new Set([
  "/produto", "/produto/{id}", "/produto/categoria",
  "/revendedor", "/revendedor/{id}", "/revendedor/nivel",
  "/cliente", "/cliente/{id}",
  "/pedido", "/pedido/{id}",
]);

function toolName(method, path) {
  return `${method.toLowerCase()}${path.replace(/[^a-z0-9]+/g, "_").replace(/_$/, "")}`;
}

function uploadData(field, files) {
  const form = new FormData();
  for (const { nome, base64 } of files) {
    const bytes = Buffer.from(base64, "base64");
    if (bytes.toString("base64") !== base64 || bytes.length > 5 * 1024 * 1024) {
      throw new Error("Envie arquivos válidos em base64 com até 5 MB cada.");
    }
    form.append(field === "imagem" ? field : `${field}[]`, new Blob([bytes]), nome);
  }
  return form;
}

function registerIntegrationTools(server, api, textResult, errorResult) {
  for (const endpoint of endpoints) {
    const { method, path, summary, queryFields, requiredBodyFields, upload, file } = endpoint;
    const readOnly = method === "GET";
    if (readOnly && existingTools.has(path)) continue;

    const inputSchema = {};
    for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
      inputSchema[name] = name === "foto" ? z.string().regex(/^[\w-]+$/) : digits;
    }
    if (!readOnly) inputSchema.confirmar = z.literal(true).describe("Confirme com o usuário antes de enviar uma operação de escrita.");
    inputSchema.query = jsonObject.optional().describe(queryFields?.length
      ? `Parâmetros de consulta. Campos documentados: ${queryFields.join(", ")}.` : "Parâmetros de consulta da API.");

    if (upload === "imagem") {
      inputSchema.imagem = fileInput.describe("Nome do arquivo e conteúdo da imagem em base64.");
    } else if (upload) {
      inputSchema.fotos_adicionais = z.array(fileInput).min(1).max(5).describe("Imagens adicionais em base64.");
    } else if (!readOnly) {
      inputSchema.dados = jsonObject.optional().describe(requiredBodyFields?.length
        ? `Corpo JSON. Campos obrigatórios documentados: ${requiredBodyFields.join(", ")}.` : "Corpo JSON conforme o contrato do endpoint.");
    }

    server.registerTool(toolName(method, path), {
      title: summary || `${method} ${path}`,
      description: [
        `${method} ${path} da API Jueri.`,
        file ? "Retorna o PDF codificado em base64." : "",
      ].filter(Boolean).join(" "),
      inputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
    }, async args => {
      try {
        const url = path.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(String(args[name])));
        const data = upload ? uploadData(upload, upload === "imagem" ? [args.imagem] : args.fotos_adicionais) : args.dados;
        const response = await api.request({
          method, url, params: args.query, data,
          ...(upload ? { headers: { "Content-Type": "multipart/form-data" } } : {}),
          ...(file ? { responseType: "arraybuffer", headers: { Accept: "application/pdf, application/json" } } : {}),
        });
        if (file) {
          return textResult({
            tipo: response.headers["content-type"] ?? "application/pdf",
            base64: Buffer.from(response.data).toString("base64"),
          });
        }
        return textResult(response.data === "" ? { status: response.status } : response.data);
      } catch (error) {
        return errorResult(error);
      }
    });
  }
}

module.exports = { digits, endpoints, registerIntegrationTools, toolName };
