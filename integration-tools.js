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

const aliases = legacyTools(digits);

function toolName(method, path) {
  return `${method.toLowerCase()}${path.replace(/[^a-z0-9]+/g, "_").replace(/_$/, "")}`;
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

function registerIntegrationTools(server, api, requestSignal, log) {
  for (const endpoint of endpoints) {
    const { method, path, summary, queryFields, requiredBodyFields, upload, file } = endpoint;
    const readOnly = method === "GET";
    const alias = readOnly ? aliases[path] : undefined;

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

    server.registerTool(alias?.name ?? toolName(method, path), {
      title: alias?.title ?? summary ?? `${method} ${path}`,
      description: alias?.description ?? [
        `${method} ${path} da API Jueri.`,
        file ? "Retorna o PDF codificado em base64." : "",
      ].filter(Boolean).join(" "),
      inputSchema: alias?.inputSchema ?? inputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
    }, async (args, extra) => {
      try {
        const url = path.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(String(args[name])));
        const files = upload === "imagem" ? [args.imagem] : args.fotos_adicionais;
        const data = upload ? uploadData(upload, files) : args.dados;
        const params = alias
          ? Object.fromEntries(Object.entries(args).filter(([key, value]) => key !== "id" && value != null && value !== ""))
          : args.query;
        const signal = AbortSignal.any([requestSignal, extra.signal]);
        const result = await api.request({ method, url, params, data, file, signal });
        return { content: [{ type: "text", text: JSON.stringify(result ?? null, null, 2) }] };
      } catch (error) {
        log("jueri_request_failed", {
          tool: alias?.name ?? toolName(method, path),
          status: error.response?.status,
          canceled: error.code === "ERR_CANCELED",
        });
        return { content: [{ type: "text", text: publicError(error) }], isError: true };
      }
    });
  }
}

module.exports = { endpoints, registerIntegrationTools, toolName };
