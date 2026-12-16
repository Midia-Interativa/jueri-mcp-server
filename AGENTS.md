# Working on Jueri MCP Server

This repository serves the Jueri integration API through one stateless Streamable HTTP endpoint at `/mcp`. Use Node.js 26 for production and keep compatibility with the CI matrix of Node.js 22, 24, and 26.

## Code and contracts

- `server.js` owns authentication, origin checks, body limits, the SDK handler, health endpoints, and shutdown.
- `config.js` validates environment settings. Update `.env.example` and the README when a setting changes.
- `endpoints.json` is the route allowlist. Check new methods, paths, input formats, and permissions against the [Jueri API index for agents](https://jueri.com.br/sis/docs/llms.txt) and Laravel route metadata when available. Exclude admin-only routes, hidden routes, first-party routes, and endpoints that handle credentials or expose raw webhook logs.
- `integration-tools.js` applies tool allowlists and maps tool arguments onto API requests. Preserve names and input shapes in `legacy-tools.js` for existing connectors.
- `jueri-client.js` owns the configured upstream and request deadlines. Keep the connector credential separate from the Jueri token. Do not follow redirects, automatically retry writes, or accept a client-selected tenant, upstream URL, or authorization header.
- Use the official [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/). The default transport mode supports July 2026 and older Streamable HTTP clients. Cover both if you change transport behavior.

## Security and verification

- Keep write tools disabled unless the operator enables individual names in `MCP_WRITE_TOOLS`. Keep `confirmar: true` and leave interactive user confirmation to the client.
- Preserve request limits and webhook redaction. Avoid logging credentials, request bodies, upstream response bodies, and signed download URLs.
- Use mock upstreams on loopback and synthetic credentials. Never test against customer data or issue live writes from automated tests.
- Run `npm ci`, `npm test`, and `npm audit --omit=dev --audit-level=high`. If you change startup or packaging, build the Docker image and check `/readyz` and a real MCP connection before reporting the change as verified.
- The repository is public. Keep real `.env` files and tokens out of commits, fixtures, command output, and documentation.
