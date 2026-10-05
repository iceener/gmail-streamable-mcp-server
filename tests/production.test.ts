import { expect, test } from 'bun:test';
import { ConfigError, parseConfig } from '../src/platform/config';
import { GMAIL_SCOPES } from '../src/services/google-oauth';
import { Settings } from '../src/settings';
import {
  DEVELOPMENT,
  describePrivate,
  digestOf,
  EXAMPLE,
  PRIVATE,
  PRODUCTION_VARS,
  servedAs,
  shapeOf,
  type WranglerConfig,
} from './production-config';

/** The deployed Worker's secrets. Renaming one signs every user out or breaks sign-in. */
const DEPLOYED_SECRETS = ['PROVIDER_CLIENT_ID', 'PROVIDER_CLIENT_SECRET', 'RS_TOKENS_ENC_KEY'];

/** The stand-in production vars, from wrangler.production.example.jsonc. */
function productionVars(): Record<string, string> {
  return { ...PRODUCTION_VARS };
}

test('the production vars, with the deployed secrets, are a valid configuration', () => {
  const config = parseConfig({
    ...productionVars(),
    PROVIDER_CLIENT_ID: 'id',
    PROVIDER_CLIENT_SECRET: 'secret',
    RS_TOKENS_ENC_KEY: Buffer.alloc(32).toString('base64url'),
  });
  expect(config.environment).toBe('production');
  expect(config.auth.mode).toBe('oauth');
  expect(config.publicUrl.href).toBe('https://gmail-mcp.example.workers.dev/mcp');
});

test('every deployed secret is declared in src/settings.ts', () => {
  expect(Object.keys(Settings.shape)).toEqual(expect.arrayContaining(DEPLOYED_SECRETS));
});

test('tokens need exactly the scopes Google is asked for', () => {
  // OAUTH_SCOPES is what every MCP request must carry; the proxy asks Google for GMAIL_SCOPES.
  // If they drifted apart, every token Google issues would be refused with 403.
  expect(productionVars().OAUTH_SCOPES?.split(' ')).toEqual([...GMAIL_SCOPES]);
});

test('the Google client ID and secret are set together', () => {
  expect(() => parseConfig({ PROVIDER_CLIENT_ID: 'id' })).toThrow(ConfigError);
  expect(() =>
    parseConfig({ PROVIDER_CLIENT_ID: 'id', PROVIDER_CLIENT_SECRET: 's' }),
  ).not.toThrow();
});

test('the redirect allowlist is a trimmed, de-duplicated list', () => {
  const config = parseConfig({
    PROXY_REDIRECT_ALLOWLIST: ' alice://oauth/callback, https://a.example/,alice://oauth/callback',
  });
  expect(config.settings.PROXY_REDIRECT_ALLOWLIST).toEqual([
    'alice://oauth/callback',
    'https://a.example/',
  ]);
});

/** The callbacks of the public clients. Every production allowlist lists them. */
const CLIENT_CALLBACKS = [
  'alice://oauth/callback',
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'http://127.0.0.1:*/oauth/callback',
];

test('the production Worker: name, workers.dev, KV, Durable Object, migrations', () => {
  expect(EXAMPLE.name).toBe('gmail-mcp');
  expect(EXAMPLE.workers_dev).toBe(true);
  expect(EXAMPLE.kv_namespaces?.map((namespace) => namespace.binding)).toEqual(['TOKENS']);
  expect(EXAMPLE.durable_objects).toEqual({
    bindings: [{ name: 'OAUTH_AUTHORITY', class_name: 'NativeOAuthAuthority' }],
  });
  // Applied in production. Only ever append. Development has the same list.
  expect(EXAMPLE.migrations).toEqual([
    { tag: 'v1-native-oauth-authority', new_sqlite_classes: ['NativeOAuthAuthority'] },
  ]);
  expect(DEVELOPMENT.migrations).toEqual(EXAMPLE.migrations);
});

test('production runs the same code and runtime as development', () => {
  expect(shapeOf(EXAMPLE).runtime).toEqual(shapeOf(DEVELOPMENT).runtime);
});

test("the redirect allowlist lists the public clients' callbacks", () => {
  expect(productionVars().PROXY_REDIRECT_ALLOWLIST?.split(',')).toEqual(
    expect.arrayContaining(CLIENT_CALLBACKS),
  );
});

test('the provider client ID and secret are trimmed, as before 1.1.0', () => {
  const { settings } = parseConfig({
    ...productionVars(),
    PROVIDER_CLIENT_ID: ' client-id\n',
    PROVIDER_CLIENT_SECRET: 'client-secret\n',
  });
  expect(settings.PROVIDER_CLIENT_ID).toBe('client-id');
  expect(settings.PROVIDER_CLIENT_SECRET).toBe('client-secret');
});

describePrivate('wrangler.production.jsonc, the deployed configuration', () => {
  const real = PRIVATE as WranglerConfig;
  const secrets = {
    PROVIDER_CLIENT_ID: 'id',
    PROVIDER_CLIENT_SECRET: 'secret',
    RS_TOKENS_ENC_KEY: Buffer.alloc(32).toString('base64url'),
  };

  test("has the example's shape: the same keys, vars, list lengths, bindings and migrations", () => {
    expect(shapeOf(real)).toEqual(shapeOf(EXAMPLE));
  });

  test("serves what the example serves, and lists the public clients' callbacks", () => {
    expect(servedAs(parseConfig({ ...real.vars, ...secrets }))).toEqual(
      servedAs(parseConfig({ ...EXAMPLE.vars, ...secrets })),
    );
    expect(real.vars.PROXY_REDIRECT_ALLOWLIST?.split(',')).toEqual(
      expect.arrayContaining(CLIENT_CALLBACKS),
    );
  });

  test('is unchanged since the last deliberate production change', () => {
    // Any edit to wrangler.production.jsonc changes this digest. Update it in the same commit
    // as a deliberate production change; the values themselves stay out of the repository.
    expect(digestOf(real)).toBe('e37dc3c50118241c7402aee7f1a6601681328953fca49f72d9014279868dec83');
  });
});
