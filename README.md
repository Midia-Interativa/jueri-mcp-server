# Jueri MCP Server

Conecta clientes MCP à API de integração do Jueri por Streamable HTTP em `/mcp`. O SDK TypeScript v2 atende a revisão `2026-07-28` e os clientes Streamable HTTP anteriores pelo mesmo endpoint. O [catálogo de rotas](endpoints.json) contém 90 operações. Por padrão, o servidor disponibiliza 43 ferramentas de consulta. O Jueri valida o acesso à empresa, os escopos do token e as permissões do usuário.

As ferramentas originais, como `listar_pecas` e `buscar_pedido`, mantêm seus nomes e argumentos. As demais usam o método HTTP e a rota, como `get_financeiro_contas_receber` e `post_pedido`. Passe filtros em `query` e o corpo JSON em `dados` conforme a [documentação da API](https://jueri.com.br/sis/docs/). O operador precisa autorizar cada ferramenta de escrita em `MCP_WRITE_TOOLS`. Cada chamada autorizada exige `confirmar: true`. Cabe ao cliente obter a confirmação do usuário antes de enviar esse argumento.

Para uma instalação voltada a estoque, por exemplo, use `MCP_READ_TOOLS=listar_pecas,buscar_peca` e um token Jueri com escopo de consulta de produtos. Gere o segredo do conector com `openssl rand -hex 32` e limite o acesso a clientes confiáveis. [Princípio do menor privilégio no MCP](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices)

Alterações de senha, criação e edição de webhooks e leitura de logs brutos de webhooks ficam no Jueri. O MCP omite a chave de assinatura e a URL de destino nas consultas de webhooks.

Para uploads, envie `imagem: {nome, base64}` ou uma lista desses objetos em `fotos_adicionais`. Cada arquivo pode ter até 5 MiB. PDFs de pedidos são retornados em base64. Use `get_nota_fiscal_id_links` para obter os links assinados dos arquivos fiscais.

## Configuração

Use Node.js 26 em produção. A CI também testa Node.js 22 e 24. Gere o token em **Jueri → Configuração → Tokens**.

| Variável | Padrão | Uso |
|---|---|---|
| `JUERI_TOKEN` | Obrigatória | Token da API Jueri com as permissões necessárias |
| `MCP_SHARED_SECRET` | Obrigatória | Segredo do conector com pelo menos 32 caracteres, distinto do token Jueri. Gere um valor no [RandomKeygen](https://randomkeygen.com/api-key). |
| `JUERI_CLIENTE_SISTEMA` | `1` | ID da empresa autorizada pelo token |
| `JUERI_BASE_URL` | `https://jueri.com.br/sis` | URL HTTPS do Jueri. HTTP é aceito para testes em loopback |
| `HOST` | `127.0.0.1` | Endereço de escuta. Use `0.0.0.0` em um contêiner ou serviço gerenciado |
| `PORT` | `3000` | Porta HTTP |
| `MCP_READ_TOOLS` | Todas as consultas | Nomes exatos das ferramentas de consulta, separados por vírgula |
| `MCP_WRITE_TOOLS` | Vazia | Nomes exatos das ferramentas de escrita, separados por vírgula |
| `MCP_PROTOCOL_MODE` | `dual` | Use `modern` para aceitar somente a revisão `2026-07-28` |
| `MCP_ALLOWED_ORIGINS` | Vazia | Origens separadas por vírgula para clientes que enviam `Origin` |
| `JUERI_TIMEOUT_MS` | `45000` | Prazo total de uma chamada à API |
| `MCP_MAX_ACTIVE_REQUESTS` | `8` | Limite de chamadas MCP simultâneas por processo |

```sh
npm ci
cp .env.example .env
```

Preencha `JUERI_TOKEN` e `MCP_SHARED_SECRET` no `.env`. Informe em `JUERI_CLIENTE_SISTEMA` o ID da empresa à qual o token tem acesso. Em seguida, inicie o servidor.

```sh
node --env-file=.env server.js
```

Configure o cliente para enviar `Authorization: Bearer <MCP_SHARED_SECRET>` e apontar para a URL do servidor com `/mcp`. Clientes sem cabeçalho `Origin` podem conectar normalmente. Quando presente, a origem precisa corresponder a uma entrada da lista configurada. [Especificação do transporte MCP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)

Cada instância atende uma empresa usando um token de integração Jueri. Use a instância com um conector confiável ou com clientes que possam compartilhar exatamente o mesmo nível de acesso. O segredo do conector é validado a cada chamada e o servidor usa a credencial Jueri separada nas chamadas à API. A autenticação por segredo compartilhado não implementa OAuth por usuário ou cliente. [Especificação de autorização MCP](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

## Deploy

### Render

1. No [Render](https://dashboard.render.com/), crie um **Web Service** conectado ao repositório [Midia-Interativa/jueri-mcp-server](https://github.com/Midia-Interativa/jueri-mcp-server). Selecione a branch `main` e o runtime **Docker**.
2. Use o `Dockerfile` da raiz e mantenha o comando padrão da imagem. Em **Environment**, adicione `JUERI_TOKEN`, `MCP_SHARED_SECRET` e o `JUERI_CLIENTE_SISTEMA` autorizado pelo token. Defina `HOST=0.0.0.0` e `PORT=3000`.
3. Em **Advanced**, configure **Health Check Path** como `/readyz` e inicie o deploy. Guarde os segredos nas variáveis do serviço. O `.env` local fica fora do repositório e da imagem.
4. Quando o serviço estiver ativo, confirme que `https://SEU-SERVICO.onrender.com/readyz` retorna `{"status":"ready"}`. Use `https://SEU-SERVICO.onrender.com/mcp` como URL do conector.

[Deploy de serviços web com Docker no Render](https://render.com/docs/web-services)

### Docker em um servidor próprio

```sh
docker build -t jueri-mcp-server .
docker run -d --name jueri-mcp-server --restart unless-stopped \
  --env-file .env -e HOST=0.0.0.0 -e PORT=3000 \
  -p 127.0.0.1:3000:3000 jueri-mcp-server
```

No servidor próprio, configure um proxy reverso HTTPS para encaminhar as requisições a `127.0.0.1:3000`, preservando o caminho `/mcp` e o cabeçalho `Authorization`. Use a URL pública HTTPS com `/mcp` no Claude. Em hospedagem gerenciada, use o HTTPS do provedor. Use `GET /healthz` para verificar o processo e `GET /readyz` para verificar se ele está aceitando chamadas. A prontidão é local ao servidor MCP. O processo encerra conexões abertas após até 30 segundos durante o desligamento. [Express sobre health checks e desligamento](https://expressjs.com/en/advanced/healthcheck-graceful-shutdown/)

Os logs JSON incluem ID da requisição, status e duração. O servidor evita registrar credenciais e corpos de requisição ou resposta. Operações de escrita são enviadas uma vez. Se uma chamada expirar, confirme o estado no Jueri antes de reenviá-la.

## Conectar no Claude

### Claude na web ou no aplicativo

1. Abra **Connectors** e escolha **Add custom connector**. Em Team ou Enterprise, um administrador com permissão para adicionar conectores configura o serviço em **Organization settings → Connectors → Add → Custom → Web**.
2. Informe um nome como **Jueri** e a URL pública completa, por exemplo `https://SEU-SERVICO.onrender.com/mcp`.
3. Em **Sign-in method**, selecione **API key**. Cole o valor de `MCP_SHARED_SECRET` e escolha **Authorization: Bearer** em **Send as**. O Claude adiciona o prefixo `Bearer`.
4. Adicione o conector. Selecione **Connect** quando solicitado e habilite **Jueri** em **Connectors** na conversa. Para verificar, peça ao Claude para chamar `get_status`.

O conector recebe apenas `MCP_SHARED_SECRET`. Mantenha `JUERI_TOKEN` nas variáveis do servidor. Em uma organização, compartilhe o conector apenas com pessoas que podem usar as permissões desse token. [Conectores personalizados no Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

### Claude Code

Adicione a entrada abaixo ao `.mcp.json` do projeto. Exporte `MCP_SHARED_SECRET` no ambiente em que o Claude Code será iniciado e substitua a URL pelo endereço do seu deploy.

```json
{
  "mcpServers": {
    "jueri": {
      "type": "http",
      "url": "https://SEU-SERVICO.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer ${MCP_SHARED_SECRET}"
      }
    }
  }
}
```

Preserve a referência `${MCP_SHARED_SECRET}` no arquivo. Após iniciar o Claude Code, use `/mcp` para verificar a conexão e chame `get_status` para validar o token Jueri. Quando o servidor roda na mesma máquina que o Claude Code, a URL também pode ser `http://127.0.0.1:3000/mcp`. [Configuração MCP do Claude Code](https://code.claude.com/docs/en/mcp)

## Verificação

Com o servidor iniciado, `curl --fail http://127.0.0.1:3000/readyz` deve retornar `{"status":"ready"}`. Depois conecte um cliente MCP e liste as ferramentas. Na configuração padrão, a lista tem 43 consultas. Por fim, chame `get_status` para verificar o token e a comunicação com o Jueri.

## Testes

```sh
npm ci
npm test
npm audit --omit=dev
```

Os testes usam um cliente MCP real e uma API Jueri simulada em loopback. Nenhum token ou acesso ao Jueri de produção é necessário.
