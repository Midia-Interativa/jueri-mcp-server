function integer(env, key, fallback, min, max) {
  const value = env[key] ?? String(fallback);
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${key} precisa ser um inteiro entre ${min} e ${max}.`);
  }
  return number;
}

function parseUrl(value, key) {
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol === "https:" || (url.protocol === "http:" && loopback)) &&
      !url.username && !url.password && !url.search && !url.hash) return url;
  } catch {
    // Do not include configuration values in errors.
  }
  throw new Error(`${key} exige URL HTTPS ou HTTP local, sem credenciais, parâmetros ou fragmento.`);
}

function toolSet(value = "") {
  return new Set(value.split(",").map(name => name.trim()).filter(Boolean));
}

function readConfig(env = process.env) {
  const apiToken = env.JUERI_TOKEN?.trim();
  const sharedSecret = env.MCP_SHARED_SECRET?.trim();
  if (!apiToken || !sharedSecret) throw new Error("Configure JUERI_TOKEN e MCP_SHARED_SECRET.");
  if (apiToken === sharedSecret) throw new Error("MCP_SHARED_SECRET deve ser diferente de JUERI_TOKEN.");
  if (sharedSecret.length < 32) throw new Error("MCP_SHARED_SECRET precisa ter pelo menos 32 caracteres.");
  if (/\s/.test(apiToken) || /\s/.test(sharedSecret)) throw new Error("Os tokens devem ser enviados sem espaços.");

  const base = parseUrl(env.JUERI_BASE_URL || "https://jueri.com.br/sis", "JUERI_BASE_URL");
  const tenantId = integer(env, "JUERI_CLIENTE_SISTEMA", 1, 1, Number.MAX_SAFE_INTEGER);

  const protocolMode = env.MCP_PROTOCOL_MODE ?? "dual";
  if (!["dual", "modern"].includes(protocolMode)) throw new Error("MCP_PROTOCOL_MODE deve ser dual ou modern.");

  const allowedOrigins = new Set();
  for (const value of (env.MCP_ALLOWED_ORIGINS ?? "").split(",").map(item => item.trim()).filter(Boolean)) {
    const url = parseUrl(value, "MCP_ALLOWED_ORIGINS");
    if (url.pathname !== "/") throw new Error("MCP_ALLOWED_ORIGINS aceita origens, sem caminhos.");
    allowedOrigins.add(url.origin);
  }

  return {
    apiBaseUrl: `${base.href.replace(/\/+$/, "")}/api/v1/${tenantId}`,
    apiToken,
    sharedSecret,
    allowedOrigins,
    protocolMode,
    readTools: env.MCP_READ_TOOLS === undefined ? null : toolSet(env.MCP_READ_TOOLS),
    writeTools: toolSet(env.MCP_WRITE_TOOLS),
    host: env.HOST || "127.0.0.1",
    port: integer(env, "PORT", 3000, 1, 65535),
    apiTimeoutMs: integer(env, "JUERI_TIMEOUT_MS", 45000, 1000, 120000),
    maxActiveRequests: integer(env, "MCP_MAX_ACTIVE_REQUESTS", 8, 1, 64),
  };
}

module.exports = { readConfig };
