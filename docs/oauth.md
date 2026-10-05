# The OAuth proxy

MCP clients cannot use Google's OAuth directly. A Google token is not issued for this server, and the MCP specification forbids passing a client's token to another API. So this server is the **authorization server** that MCP clients use. Behind it, the server signs the user in with Google and keeps the Google tokens. The template calls this pattern "Be your own authorization server" (template `docs/auth.md`).

This document is for two readers: the operator of this server, and the next person who ports a proxy (Google Calendar, Linear, Spotify). The code in `src/oauth/` is the same for every provider. Only one small module describes the provider.

## Layout

| File | Provider-specific? | Function |
|---|---|---|
| `src/services/google-oauth.ts` | **Yes** | Google's endpoints, the Gmail scopes, the offline-access parameters, and how to read Google's token response. |
| `src/oauth/proxy.ts` | No | `createOAuthProxy`: the verifier, the metadata and the routes. Checks that `OAUTH_*` name this server. Serves the older discovery locations. |
| `src/oauth/routes.ts` | No | The HTTP endpoints, CORS, `no-store`, and the error answers. |
| `src/oauth/flow.ts` | No | Authorize, provider callback, token (code and refresh), registration. |
| `src/oauth/verifier.ts` | No | Checks the issued tokens for MCP requests, refreshes the provider token, and puts it in `authInfo.extra`. |
| `src/oauth/provider.ts` | No | The `OAuthProvider` interface, and the call to the provider's token endpoint. |
| `src/oauth/redirect-policy.ts` | No | Which client redirect URIs are allowed. |
| `src/oauth/authority.ts` | No | The state machine for registrations, transactions and codes. |
| `src/oauth/authority-do.ts` | No | The authority on Workers: the `NativeOAuthAuthority` Durable Object. |
| `src/oauth/authority-file.ts` | No | The authority on Bun: one file for each client. |
| `src/oauth/token-store*.ts` | No | Issued tokens: the interface and memory store, Workers KV, a file on Bun. |
| `src/oauth/crypto.ts`, `encoding.ts`, `errors.ts`, `input.ts` | No | AES-GCM, PKCE, base64, the error convention, request parsing. |

The proxy connects to the template only through the hooks in `src/server.ts`. `src/platform/` does not change.

| Template hook | What the proxy puts there |
|---|---|
| `Runtime` | `{ tokens, authority }`: KV and the Durable Object from `src/worker.ts`, files from `src/bun.ts`. |
| `Deps.oauth` | The proxy, made by `createOAuthProxy` in `createDeps`. |
| `createVerifier` | `deps.oauth.verifier`. |
| `oauthMetadata` | `deps.oauth.metadata(oauth)`: the published RFC 8414 document. |
| `routes` | `deps.oauth.mount(app, oauth, serverInfo.title)`, in OAuth mode only. |

The platform does the rest: it publishes the protected-resource document, checks every token's audience (`expectedResource`) and scopes (`OAUTH_SCOPES`), and removes the client's token before tools run.

## Options

`createOAuthProxy` has two options. The defaults are the stricter behavior. This server uses both defaults.

| Option | Default | This server | Effect |
|---|---|---|---|
| `bindGrants` | `true` | `true` | With `true`, each issued token record carries `oauth: { clientId, resource }`, and a refresh needs the same `client_id`. With `false`, records have no binding, and a refresh needs no `client_id`. |
| `discoveryAliases` | `true` | `true` | With `true`, the discovery documents are also served at `/.well-known/oauth-protected-resource`, `/mcp/.well-known/oauth-protected-resource` and `/mcp/.well-known/oauth-authorization-server`, the locations some 2025-era clients try. These are routes, so the Origin check applies. |

These are rules, not options:

- When the token store can't be reached (a KV outage), an MCP request gets `500`, so the client keeps its token and retries. A token that isn't stored, or a record that won't decrypt, gets `401`, and the client refreshes or signs in again.
- KV errors name only the operation and the kind of record (`KV write failed (refresh record)`): the KV keys contain the tokens, and KV's own messages can repeat the key.
- On Bun, records loaded from the token file stay for a week, even when the provider access token has expired, so the verifier can refresh them.

## The flow

1. **Register.** The client sends `POST /register` with its redirect URIs. Only public clients are accepted (`token_endpoint_auth_method: none`). The authority stores the client in a new Durable Object. The answer has a `client_id` of 32 characters. There is no registration access token.
2. **Authorize.** The client sends the user to `GET /authorize` with `client_id`, `redirect_uri`, `code_challenge` (S256 only), and optionally `state` and `resource`. If `resource` is given, it must be `MCP_PUBLIC_URL` exactly. The proxy stores a transaction for 10 minutes and sends the user to Google. Google receives the proxy's client ID, the proxy's callback, the Gmail scopes, `access_type=offline`, `prompt=consent`, and an opaque handle as `state`. Google never sees the client's redirect URI or state.
3. **Callback.** Google sends the user to `GET /oauth/callback?code=…&state=<handle>`. The proxy claims the transaction **before** it calls Google, so a replayed or concurrent callback fails. Then the proxy exchanges the code at Google's token endpoint (HTTP Basic authentication) and encrypts the Google tokens into a code for the client. The code is valid for 2 minutes. The proxy sends the user to the client's redirect URI, exactly as registered, with `code` and the client's `state`.
4. **Token.** The client sends `POST /token` with the code, `client_id`, `redirect_uri` and `code_verifier`. The authority redeems the code once, and only if all four match. The proxy issues two opaque tokens (32 characters each), bound to the client and to `MCP_PUBLIC_URL`. A failed match leaves the code usable; a redeemed code never comes back, even if a later step fails.
5. **MCP requests.** The client sends `Authorization: Bearer <access token>`. The verifier finds the record. If the Google token expires in less than one minute, the verifier refreshes it at Google and stores it. The tools get the Google token as `authInfo.extra.providerAccessToken`.
6. **Refresh.** The client sends `POST /token` with `grant_type=refresh_token`. Records with a binding need the same `client_id`. The proxy refreshes the Google token if it expires in less than one minute. The access token changes only when Google returns a new refresh token; the refresh token never changes.

Records issued before 2026-09 have no binding (`oauth` field). They stay usable without a `client_id`. For them, the caller ID is a hash of the token, and an empty scope list means the configured scopes.

## Endpoints

| Endpoint | Answers |
|---|---|
| `POST /register` | `201` with the client. `400 invalid_client_metadata` or `invalid_redirect_uri`. |
| `GET /authorize` | `302` to Google. `400` with `unsupported_response_type`, `invalid_client`, `invalid_request` or `invalid_target`. |
| `GET /oauth/callback` | `302` to the client. `400 invalid_callback` or `invalid_grant`. `503 server_error` if Google refuses the code. |
| `POST /token` | `200` with `access_token`, `refresh_token`, `token_type: bearer`, `expires_in`, `scope`. `400` with `invalid_grant`, `invalid_target`, `unsupported_grant_type`, `missing_refresh_token` or `invalid_request`. |
| `POST /revoke` | `200 {"status":"ok"}`. It changes nothing (see "Limits"). |
| `/.well-known/oauth-authorization-server` | The metadata, from any origin (the platform serves it). |
| `/.well-known/oauth-protected-resource/mcp` | The protected-resource metadata, from any origin (the platform serves it). |
| `/.well-known/oauth-protected-resource`, `/mcp/.well-known/oauth-protected-resource`, `/mcp/.well-known/oauth-authorization-server` | The same documents, at the locations that the server used before 1.1.0. 2025-era clients use the first one as a fallback. These are routes, so the Origin check applies. |

Every OAuth answer has `Cache-Control: no-store`. Bodies are limited to 16 KiB (`413 request_too_large`). A repeated field is `400 invalid_request`. Any other failure (storage, Google, a bug) is `503 server_error`; the details go to the log, not to the client.

Errors travel as `Error` messages that start with the OAuth error code. Only a plain message survives the Durable Object RPC boundary, so do not replace the convention with error classes.

## Redirect URIs

A client may use a redirect URI only if it registered the URI and one of these rules allows it:

1. **Native loopback.** A client with `application_type: native` may use `http://127.0.0.1:<port>/<path>`. At `/authorize` it may use another port, but the same path. The server refuses `localhost`, IPv6, numeric aliases of 127.0.0.1, user info, queries, fragments and dot segments. The raw spelling is kept, so `:80` stays.
2. **Allowlist.** An entry in `PROXY_REDIRECT_ALLOWLIST`: an exact URI (HTTPS or a custom scheme such as `alice://oauth/callback`), or an HTTPS origin (`https://host/`) that allows every path on that origin. Plain `http` entries never match: loopback uses rule 1 only. So the production entry `http://127.0.0.1:*/oauth/callback` has no effect; it is kept so that the value did not change.

The callback checks the rules again before it calls Google. If you remove an entry, transactions in progress for it fail.

## Storage

Do not change these formats. Records that exist in production use them.

**Issued tokens (Workers KV `TOKENS`).** Each record is written twice, as `rs:access:<access token>` and `rs:refresh:<refresh token>`:

```json
{
  "rs_access_token": "…",
  "rs_refresh_token": "…",
  "oauth": { "clientId": "…", "resource": "https://gmail-mcp.example.workers.dev/mcp" },
  "provider": { "access_token": "…", "refresh_token": "…", "expires_at": 1790000000000, "scopes": ["…"] },
  "created_at": 1790000000000
}
```

The value is AES-256-GCM with `RS_TOKENS_ENC_KEY`: `base64url(iv[12] || ciphertext || tag[16])`. Without a key, the value is plain JSON. Every write also goes to memory, so a failed KV write still works in the same isolate. KV is eventually consistent, so it never decides whether a code was used: the authority does.

**Authorization state (Durable Object `OAUTH_AUTHORITY`, class `NativeOAuthAuthority`, migration tag `v1-native-oauth-authority`).** There is one object for each client, named by its `client_id`, with one SQLite row (`authority` table, `id = 1`) that holds a JSON document: `{ client, transactions, codes }`. Each command reads, checks and writes in one `transactionSync`. A client has at most 100 open transactions and codes. An alarm removes expired entries. Inside a code, the Google tokens are `enc:` and the KV layout.

**Bun.** The tokens are in one file (`RS_TOKENS_FILE`, default `.data/rs-tokens.json`): `{ version: 1, encrypted, records }`, encrypted whole as `base64url(iv[12] || tag[16] || ciphertext)`. The authority keeps one file for each client in `<RS_TOKENS_FILE>.oauth-authority/`. Only one Bun process may use these files.

## Limits

- **Revocation does nothing.** `/revoke` answers `200` and keeps the tokens. Tokens end when the user removes the app at Google, or when the refresh at Google fails.
- **Refresh tokens are not rotated.** The proxy's refresh token stays the same for the life of the grant. Replay of a stolen refresh token is not detected.
- **Client ID metadata documents (CIMD) are not supported.** The metadata says `client_id_metadata_document_supported: false`. Clients must register.
- **No rate limit on `/register`.** Each registration makes a Durable Object.
- **Refresh races.** Two requests at the same moment can both refresh the Google token. Both results are valid.

## Rollback

A Durable Object migration does not reverse when you deploy older code. Keep the `NativeOAuthAuthority` class, the `OAUTH_AUTHORITY` binding and the migration list. Fix forward. Do not restore an authority backup: it can bring back codes that were already used. Do not change `RS_TOKENS_ENC_KEY`: all stored tokens become unreadable, and all users must sign in again.

## Port another provider

Use this procedure to move a sibling proxy (Google Calendar, Linear, Spotify) to this layout.

1. Record the "before" state from the checkpoint commit, as this repository does in `tests/fixtures/`: the MCP contract, the route matrix (in workerd, with the deployed vars), and a set of records that the old code wrote (KV, token file, an authority document).
2. Copy `src/oauth/` without changes.
3. Write `src/services/<provider>-oauth.ts`. It exports an `OAuthProvider`: `name`, `authorizationUrl`, `tokenUrl`, `scopes`, `authorizationParams` and `readTokens`. Use `readStandardTokenResponse` if the provider answers as RFC 6749 describes. If the scopes come back in another form (a comma-separated string, an array), write your own `readTokens`.
4. In `src/server.ts`, copy `Runtime`, `Deps.oauth`, the `createOAuthProxy` call in `createDeps`, and the three hooks from this repository.
5. In `src/worker.ts`, export `NativeOAuthAuthority` and build `Runtime` from `env.TOKENS` and `env.OAUTH_AUTHORITY`. In `src/bun.ts`, build it from `FileTokenStore` and `FileOAuthAuthority`.
6. In `src/settings.ts`, declare the secrets **with their deployed names**. Do not rename a deployed secret. If the deployed name differs from this repository's (for example `TOKENS_ENC_KEY` or `SPOTIFY_CLIENT_SECRET`), keep the deployed name and pass it to `createOAuthProxy`.
7. In `wrangler.production.jsonc`, map the old vars as `CHANGELOG.md` shows for 1.1.0. Keep every applied migration tag, in order. Keep the KV namespace ID.
8. Copy `tests/oauth/`, `tests/contract.test.ts`, `tests/routes.test.ts`, `tests/production.test.ts` and the smoke scripts. Change the provider stand-in (`tests/oauth/fixture.ts`, `scripts/mock-google.ts`) to your provider's endpoints and answers.

Before you port, read the sibling's deployed bindings and vars (`bunx wrangler versions view <version> --name <worker>`). Look for differences from gmail-mcp, for example a different encryption-key secret name, more than one applied migration tag, an extra required-scopes setting, or provider settings with their own prefix.
