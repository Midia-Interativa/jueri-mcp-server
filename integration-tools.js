const { z } = require("zod");
const endpoints = require("./endpoints.json");
const legacyTools = require("./legacy-tools");
const { publicError, ToolInputError } = require("./jueri-client");

const digits = z.union([z.number().int().nonnegative().safe(), z.string().regex(/^\d+$/)]);
const fileInput = z.object({
  nome: z.string().regex(/^[\w.-]+$/).max(255),
  base64: z.string().max(Math.ceil((5 * 1024 * 1024) / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const jsonObject = z.record(z.string(), z.unknown());
const requestFields = jsonObject.refine(
  value => Object.keys(value).every(key =>
    !/[\u0000-\u001f]/.test(key) && key.trimStart().split("[", 1)[0].replace(/[ .]/g, "_") !== "_method",
  ),
  "A requisição contém um nome de campo reservado ou inválido.",
);

const aliases = legacyTools(digits);

function toolName(method, path) {
  return `${method.toLowerCase()}${path.replace(/[^a-z0-9]+/g, "_").replace(/_$/, "")}`;
}

function selectIntegrationEndpoints({ readTools, writeTools }) {
  for (const [names, readOnly, variable] of [
    [readTools, true, "MCP_READ_TOOLS"],
    [writeTools, false, "MCP_WRITE_TOOLS"],
  ]) {
    if (names === null) continue;
    const available = new Set(endpoints
      .filter(endpoint => (endpoint.method === "GET") === readOnly)
      .map(endpoint => endpointName(endpoint)));
    if ([...names].some(name => !available.has(name))) {
      throw new Error(`${variable} contém uma ferramenta desconhecida ou incompatível com a operação.`);
    }
  }

  return endpoints.filter(endpoint => {
    const allowed = endpoint.method === "GET" ? readTools : writeTools;
    return allowed === null || allowed.has(endpointName(endpoint));
  });
}

function endpointName({ method, path }) {
  return (method === "GET" ? aliases[path]?.name : undefined) ?? toolName(method, path);
}

function omitWebhookSecrets(key, value) {
  if (key === "chave" || key === "url") return undefined;
  return value;
}

function uploadData(field, files) {
  const form = new FormData();
  for (const { nome, base64 } of files) {
    const bytes = Buffer.from(base64, "base64");
    if (bytes.toString("base64") !== base64 || bytes.length > 5 * 1024 * 1024) {
      throw new ToolInputError("Envie arquivos válidos em base64 com até 5 MB cada.");
    }
    form.append(field === "imagem" ? field : `${field}[]`, new Blob([bytes]), nome);
  }
  return form;
}

function registerIntegrationTools(server, api, log, enabledEndpoints, requestSignal) {
  for (const endpoint of enabledEndpoints) {
    const { method, path, summary, queryFields, requiredBodyFields, upload, file } = endpoint;
    const readOnly = method === "GET";
    const alias = readOnly ? aliases[path] : undefined;
    const name = endpointName(endpoint);

    const inputSchema = {};
    for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
      inputSchema[name] = name === "foto" ? z.string().regex(/^[\w-]+$/) : digits;
    }
    if (!readOnly) inputSchema.confirmar = z.literal(true).describe("Confirme com o usuário antes de enviar uma operação de escrita.");
    inputSchema.query = requestFields.optional().describe(queryFields?.length
      ? `Parâmetros de consulta. Campos documentados: ${queryFields.join(", ")}.` : "Parâmetros de consulta da API.");

    if (upload === "imagem") {
      inputSchema.imagem = fileInput.describe("Nome do arquivo e conteúdo da imagem em base64.");
    } else if (upload) {
      inputSchema.fotos_adicionais = z.array(fileInput).min(1).max(5).describe("Imagens adicionais em base64.");
    } else if (!readOnly) {
      inputSchema.dados = requestFields.optional().describe(requiredBodyFields?.length
        ? `Corpo JSON. Campos obrigatórios documentados: ${requiredBodyFields.join(", ")}.` : "Corpo JSON conforme o contrato do endpoint.");
    }

    server.registerTool(name, {
      title: alias?.title ?? summary ?? `${method} ${path}`,
      description: alias?.description ?? [
        `${method} ${path} da API Jueri.`,
        file ? "Retorna o PDF codificado em base64." : "",
      ].filter(Boolean).join(" "),
      inputSchema: z.object(alias?.inputSchema ?? inputSchema),
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
    }, async (args, ctx) => {
      try {
        const url = path.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(String(args[name])));
        const files = upload === "imagem" ? [args.imagem] : args.fotos_adicionais;
        const data = upload ? uploadData(upload, files) : args.dados;
        const params = alias
          ? Object.fromEntries(Object.entries(args).filter(([key, value]) => key !== "id" && value != null && value !== ""))
          : args.query;
        const signal = requestSignal ? AbortSignal.any([requestSignal, ctx.mcpReq.signal]) : ctx.mcpReq.signal;
        const result = await api.request({ method, url, params, data, file, signal });
        const mask = readOnly && (path === "/webhook" || path === "/webhook/{id}") ? omitWebhookSecrets : null;
        return { content: [{ type: "text", text: JSON.stringify(result ?? null, mask, 2) }] };
      } catch (error) {
        log("jueri_request_failed", {
          tool: name,
          status: error.response?.status,
          canceled: error.code === "ERR_CANCELED",
        });
        return { content: [{ type: "text", text: publicError(error) }], isError: true };
      }
    });
  }
}

module.exports = { endpoints, registerIntegrationTools, selectIntegrationEndpoints, toolName };
