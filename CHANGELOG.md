# Changelog

## 1.1.0 — 2026-10-05

The server now follows the [MCP server template](https://github.com/iceener/streamable-mcp-server-template) 2.1 and uses `@modelcontextprotocol/server` 2.3.0. The OAuth proxy, the stored tokens and the tool contract are the same as before. `tests/fixtures/` records the deployed code (commit `e69b69e`); `tests/contract.test.ts` and `tests/routes.test.ts` compare the server with it.

### Changed for clients

- **Tools** have titles (`Get Profile`, `Inbox Overview`, …). Names, input schemas, annotations and descriptions are the same.
- **Instructions** are sent on connect. They were written before, but never sent.
- **Server identity:** version `1.1.0`, and an icon at `/icon.svg`.
- **Capabilities:** `tools.listChanged` is `false` in both protocol eras (it was `true` for 2026-07-28 clients, but nothing ever notified), and `logging` is no longer advertised (nothing was ever logged to clients).
- **List caching:** `tools/list` and `server/discover` are cacheable by every caller (`cacheScope: public`, was `private`). The lists are the same for every caller.
- **Output schemas:** the `pattern` of the email fields (`get_profile.email`, `inbox_overview.account`) is Zod 4.6's email expression.
- **Discovery aliases** (`/.well-known/oauth-protected-resource`, `/mcp/.well-known/oauth-protected-resource`, `/mcp/.well-known/oauth-authorization-server`) serve the same documents, but a browser on an origin outside `MCP_ALLOWED_ORIGIN_HOSTNAMES` now gets `403`. The standard locations are still open to every origin.
- **Unknown paths** answer `404 {"error":"not_found"}` as JSON, not as plain text. `/health` reports the name and version.
- **A Worker that is configured wrong** answers `500 {"error":"server_misconfigured"}` to every request (was `503 {"error":"server_error"}`).
- **Token store outage:** when KV can't be reached, an MCP request gets `500` and the client keeps its token. Before, it got `401`, and the client signed in again.

### Changed for operators

- **Bun token file:** records loaded after a restart stay for a week, even when the provider access token has expired, and are refreshed on use. Before, they were dropped, and users signed in again after a restart.
- `wrangler.jsonc` for development, and the gitignored `wrangler.production.jsonc` for production, with `wrangler.production.example.jsonc` as its committed shape. `bun run deploy` is `wrangler deploy --config wrangler.production.jsonc`. A deploy replaces the vars; it no longer keeps vars that are not in the file (`--keep-vars`).
- Compatibility date `2026-09-08`.
- Bun serves MCP and OAuth on one port. The separate OAuth listener on `PORT + 1` is gone.
- Bun keeps tokens in `.data/rs-tokens.json` by default (before: in memory, unless `RS_TOKENS_FILE` was set).
- A Google refresh that the verifier stored is used for the request at once. Before, the verifier read the record again and could see an old expiry.
- OAuth failures that clients see as `503 server_error` are logged. Gmail failures are logged without the query string.

### Environment variables

| Before | Now |
|---|---|
| `AUTH_ENABLED=true`, `AUTH_STRATEGY=oauth` | `AUTH_MODE=oauth` |
| `AUTH_DISCOVERY_URL` | `OAUTH_ISSUER_URL` (same value) |
| — | `OAUTH_AUTHORIZATION_URL`, `OAUTH_TOKEN_URL`, `OAUTH_REGISTRATION_URL`: this server's `/authorize`, `/token`, `/register` |
| `OAUTH_AUTHORIZATION_URL`, `OAUTH_TOKEN_URL` (Google's) | Constants in `src/services/google-oauth.ts` |
| `OAUTH_EXTRA_AUTH_PARAMS` | Constant in `src/services/google-oauth.ts` |
| `OAUTH_SCOPES` | Same name and value. It is now the scopes that every request needs (before, `AUTH_REQUIRED_SCOPES` defaulted to it). The scopes requested at Google are the constant `GMAIL_SCOPES`. |
| `AUTH_REQUIRED_SCOPES` | `OAUTH_SCOPES` |
| `OAUTH_REDIRECT_ALLOWLIST` | `PROXY_REDIRECT_ALLOWLIST` (same value) |
| `OAUTH_REDIRECT_URI` | Removed. Its production value is also in the allowlist. |
| `OAUTH_REDIRECT_ALLOW_ALL` | Removed. It was never read. |
| `OAUTH_REVOCATION_URL`, `PROVIDER_ACCOUNTS_URL`, `OAUTH_PROXY_PUBLIC_URL`, `AUTH_RESOURCE_URI` | Removed |
| `CIMD_ENABLED`, `CIMD_FETCH_TIMEOUT_MS`, `CIMD_MAX_RESPONSE_BYTES`, `CIMD_ALLOWED_DOMAINS` | Removed |
| `MCP_NAME`, `MCP_TITLE`, `MCP_VERSION`, `MCP_DESCRIPTION`, `MCP_INSTRUCTIONS`, `MCP_WEBSITE_URL` | `serverInfo` and `instructions` in `src/server.ts` |
| `MCP_PROTOCOL_VERSION`, `AUTH_ALLOW_DIRECT_BEARER`, `AUTH_REQUIRE_RS`, `RPS_LIMIT`, `CONCURRENCY_LIMIT` | Removed. They were never read. |
| `API_KEY`, `API_KEY_HEADER`, `CUSTOM_HEADERS`, `OAUTH_CLIENT_ID`, `OAUTH_CLIENT_SECRET`, `PROVIDER_API_URL` | Removed with the unused auth strategies |
| `TOKENS_ENC_KEY` (fallback for `RS_TOKENS_ENC_KEY`) | Removed. Only `RS_TOKENS_ENC_KEY` is read. |

Unchanged: the secrets `PROVIDER_CLIENT_ID`, `PROVIDER_CLIENT_SECRET` and `RS_TOKENS_ENC_KEY`, and `MCP_PUBLIC_URL`, `MCP_ALLOWED_HOSTS`, `MCP_ALLOWED_ORIGIN_HOSTNAMES`, `MCP_LEGACY_MODE`, `MCP_MAX_REQUEST_BYTES`, `LOG_LEVEL`, `NODE_ENV`, `HOST`, `PORT`, `RS_TOKENS_FILE`.

### Removed

- The old adapters, `core/runtime.ts`, and the hand-written HTTP, security, body, logger and configuration modules. The template's `src/platform/` replaces them.
- The CIMD and SSRF helpers. Nothing imported them; the server publishes `client_id_metadata_document_supported: false`.
- The session store, and the KV transaction and code methods. The authority Durable Object replaced them in 1.0.0.
- `api.md` (a copy of Google's documentation), `env.example`, `docs/MCP_SDK_COMPATIBILITY.md`, `docs/MCP_2026_DEPLOYMENT.md` and `docs/ALICE_NATIVE_OAUTH.md`. The facts that still apply are in `docs/oauth.md` and `docs/deploy.md`.
- The `wrangler.production.jsonc`, `wrangler.local.jsonc` and `wrangler.test.jsonc` files.
