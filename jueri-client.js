const axios = require("axios");

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 26 * 1024 * 1024;

class ToolInputError extends Error {}

function createJueriClient({ apiBaseUrl, apiToken, apiTimeoutMs }) {
  const api = axios.create({
    baseURL: apiBaseUrl,
    headers: { Authorization: `Bearer ${apiToken}`, Accept: "application/json" },
    maxRedirects: 0,
    maxContentLength: MAX_RESPONSE_BYTES,
    maxBodyLength: MAX_UPLOAD_BYTES,
  });

  return {
    async request({ file, signal, ...request }) {
      const deadline = AbortSignal.timeout(apiTimeoutMs);
      const response = await api.request({
        ...request,
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        responseType: file ? "arraybuffer" : "text",
        ...(file ? { headers: { Accept: "application/pdf, application/json" } } : {}),
      });

      const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
      if (file) {
        if (type !== "application/pdf") throw new ToolInputError("A API não retornou o PDF solicitado.");
        return { tipo: type, base64: Buffer.from(response.data).toString("base64") };
      }

      if (response.data === "") return { status: response.status };
      if (type !== "application/json" && !type?.endsWith("+json")) {
        throw new ToolInputError("A API Jueri retornou um formato diferente de JSON.");
      }
      try {
        return JSON.parse(response.data);
      } catch {
        throw new ToolInputError("A API Jueri retornou JSON inválido.");
      }
    },
  };
}

function publicError(error) {
  if (error instanceof ToolInputError) return error.message;
  if (error.response) {
    const { status } = error.response;
    const messages = {
      401: "Autenticação no Jueri recusada.",
      403: "O token ou o usuário não tem acesso à operação no Jueri.",
      404: "Registro não encontrado no Jueri.",
      422: "O Jueri rejeitou os dados. Confira os campos exigidos pelo endpoint.",
      429: "O Jueri limitou as chamadas. Aguarde antes de tentar novamente.",
    };
    return messages[status] ?? `A API Jueri respondeu com HTTP ${status}.`;
  }
  if (error.code === "ERR_CANCELED") return "A chamada ao Jueri foi cancelada ou excedeu o tempo limite.";
  return "Não foi possível concluir a chamada ao Jueri.";
}

module.exports = { createJueriClient, publicError, ToolInputError };
