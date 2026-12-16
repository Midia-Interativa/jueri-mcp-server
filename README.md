# Jueri MCP Server

Conecta o Claude ao sistema de gestao Jueri (semijoias / consignacao), para
perguntar diretamente sobre pecas (produtos), consultoras (revendedores),
clientes e pedidos.

## O que este servidor faz

O servidor oferece 94 operações da API de integração Jueri, incluindo
consultas, alterações, uploads e PDFs de pedidos. O catálogo inclui rotas
de integração conforme a visibilidade definida na API. O Jueri valida as permissões do
token e do usuário em cada chamada.

- [Catálogo de métodos e rotas](endpoints.json)
- [Documentação da API Jueri](https://jueri.com.br/sis/docs/)

As dez ferramentas de consulta originais mantêm seus nomes. As demais
usam o método HTTP e a rota, como `get_financeiro_contas_receber` e
`post_pedido`. Passe filtros em `query` e o corpo JSON em `dados`, de
acordo com o contrato do endpoint. Operações de escrita exigem
`confirmar: true` após a confirmação do usuário. Para uploads, passe
`imagem: {nome, base64}` ou uma lista desses objetos em `fotos_adicionais`.

Use `get_nota_fiscal_id_links` para obter os links assinados de download
da nota fiscal. As rotas exclusivas dos aplicativos Jueri, cadastro e
recebimento de callbacks usam autenticação própria.

## 1. Gerar um token novo no Jueri

Gere um token em **Jueri → Configurações → API** e configure-o apenas
no ambiente do servidor. Defina `MCP_SHARED_SECRET` com um segredo
diferente do token da API. O conector deve enviar esse segredo no cabeçalho
`Authorization: Bearer <segredo>`.

## 2. Hospedar o servidor

Voce precisa de um lugar na internet que rode este Node.js 24 horas por dia,
com uma URL publica. Três caminhos, do mais simples ao mais tecnico:

### Opcao A — Render (recomendado, tem plano gratuito)

1. Suba esta pasta (`jueri-mcp`) para um repositorio no GitHub.
2. Crie uma conta em render.com e clique em "New +" -> "Web Service".
3. Aponte para o repositorio. Configuracao:
   - Build command: `npm install`
   - Start command: `npm start`
4. Em "Environment", adicione as variaveis: `JUERI_TOKEN`,
   `JUERI_CLIENTE_SISTEMA` (padrão `1`) e `MCP_SHARED_SECRET`.
5. Depois do deploy, o Render te da uma URL tipo
   `https://jueri-mcp-server.onrender.com`. A URL do conector sera essa +
   `/mcp`.

Limitacao do plano gratuito: o servidor "dorme" depois de alguns minutos sem
uso, e a primeira chamada depois disso demora ~30s para acordar. Para o seu
uso (perguntar de vez em quando sobre pecas/consultoras) isso normalmente e
aceitavel.

### Opcao B — VPS na Hostinger (se o seu plano for VPS)

Isso so funciona se sua assinatura Hostinger for especificamente do tipo
**VPS** (planos de hospedagem compartilhada/Web/Cloud normais nao rodam
processos Node.js persistentes). Se for VPS:

1. Acesse o VPS via SSH.
2. Instale Node 20+ (`curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt install -y nodejs`).
3. Copie esta pasta para o servidor (`scp` ou `git clone`).
4. `npm install`
5. Exporte as variáveis de ambiente ou carregue o `.env` no shell antes de iniciar.
6. Rode com um gerenciador de processos para manter no ar, por exemplo:
   `npm install -g pm2 && pm2 start server.js --name jueri-mcp`
7. Configure um dominio/subdominio apontando para o VPS e, idealmente, um
   proxy reverso com HTTPS (Nginx + Certbot). O conector do Claude deve
   apontar para `https://seu-dominio.com/mcp`.

### Opcao C — Railway / Fly.io

Processo parecido com o Render (conectar repositorio, configurar variaveis
de ambiente, pegar a URL publica). Hoje esses provedores nao tem mais planos
realmente gratuitos, apenas creditos iniciais — considere apenas se preferir
a experiencia deles a do Render.

## 3. Registrar como conector no Claude

1. No Claude, va em Customize (ou Configuracoes) -> Connectors -> Add custom
   connector.
2. Cole a URL do servidor + `/mcp` (ex:
   `https://jueri-mcp-server.onrender.com/mcp`).
3. Informe o `MCP_SHARED_SECRET` como token Bearer do conector.
4. Salve. A partir dai, basta perguntar coisas como "quantas pecas de ouro eu
   tenho em estoque?" ou "quais consultoras estao ativas?" que o Claude vai
   chamar essas ferramentas automaticamente.

## Rodando localmente (para testar antes de hospedar)

```bash
cd jueri-mcp
npm install
cp .env.example .env
# preencha JUERI_TOKEN e MCP_SHARED_SECRET no .env
set -a
. ./.env
set +a
npm start
```

O servidor sobe em `http://localhost:3000/mcp`. Voce pode testar com
qualquer cliente MCP compativel com Streamable HTTP, ou simplesmente
verificar que `http://localhost:3000/` responde `{"status":"ok"}`.
