import { afterEach, describe, expect, test } from 'bun:test';
import before from './fixtures/contract-before.json';
import { cleanup, connect, PUBLIC_URL } from './helpers';

afterEach(cleanup);

/**
 * The MCP contract clients relied on before the template migration, recorded from the deployed
 * code in `fixtures/contract-before.json`. Names, order and input schemas must match exactly.
 * Every other difference is deliberate and listed here (and in CHANGELOG.md).
 */
const TITLES: Record<string, string> = {
  get_profile: 'Get Profile',
  inbox_overview: 'Inbox Overview',
  list_labels: 'List Labels',
  modify_thread: 'Modify Threads',
  search_threads: 'Search Threads',
  get_thread: 'Get Thread',
  get_message: 'Get Message',
  create_draft: 'Create Draft',
  update_draft: 'Update Draft',
  send_draft: 'Send Draft',
};

type Schema = Record<string, unknown>;

/**
 * Zod 4.6 publishes a different regex for `.email()` than Zod 4.4 did. The only fields
 * affected are `get_profile.email` and `inbox_overview.account`, which hold the user's own
 * Gmail address. Everything else in the output schemas must match.
 */
function withoutEmailPatterns(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutEmailPatterns);
  if (!schema || typeof schema !== 'object') return schema;
  const entries = Object.entries(schema as Schema).map(([key, value]) => [
    key,
    key === 'pattern' && (schema as Schema).format === 'email'
      ? '<email pattern>'
      : withoutEmailPatterns(value),
  ]);
  return Object.fromEntries(entries);
}

for (const era of ['modern', 'legacy'] as const) {
  describe(`${era} contract`, () => {
    const recorded = before[era];
    const recordedTools = recorded['tools/list'].tools as unknown as Array<Record<string, unknown>>;

    test('the same tools, in the same order, with the same input schemas', async () => {
      const client = await connect({ era });
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(
        recordedTools.map((tool) => String(tool.name)),
      );
      for (const [index, tool] of tools.entries()) {
        const old = recordedTools[index] as Record<string, unknown>;
        expect(tool.inputSchema).toEqual(old.inputSchema as typeof tool.inputSchema);
        expect(tool.annotations).toEqual(old.annotations as typeof tool.annotations);
        expect(tool.description).toBe(old.description as string);
        expect(withoutEmailPatterns(tool.outputSchema)).toEqual(
          withoutEmailPatterns(old.outputSchema),
        );
        // Added: a display title. Nothing else is new.
        expect(tool.title).toBe(TITLES[tool.name] as string);
        expect(Object.keys(tool).sort()).toEqual([...Object.keys(old), 'title'].sort());
      }
    });

    test('only the email patterns differ in output schemas', async () => {
      const client = await connect({ era });
      const { tools } = await client.listTools();
      const changed = tools
        .filter(
          (tool, index) =>
            JSON.stringify(tool.outputSchema) !==
            JSON.stringify((recordedTools[index] as Record<string, unknown>).outputSchema),
        )
        .map((tool) => tool.name);
      expect(changed).toEqual(['get_profile', 'inbox_overview']);
    });

    test('identity, capabilities and instructions, with the deliberate differences', async () => {
      const client = await connect({ era });
      const { name, title, description } = recorded.serverInfo;

      expect(client.getServerVersion()).toEqual({
        name,
        title,
        description,
        // Changed: the version, and an icon served from the public origin.
        version: '1.1.0',
        icons: [
          { src: new URL('/icon.svg', PUBLIC_URL).href, mimeType: 'image/svg+xml', sizes: ['any'] },
        ],
      });
      // Changed: no `logging` (nothing was ever sent) and `listChanged: false` in both eras
      // (the list only changes on deploy, and nothing ever notified).
      expect(recorded.capabilities).toMatchObject({ logging: {}, tools: {} });
      expect(client.getServerCapabilities()).toEqual({ tools: { listChanged: false } });
      // Changed: the instructions the server always meant to send are now sent.
      expect(recorded.instructions).toBeNull();
      expect(client.getInstructions()).toStartWith('Start with inbox_overview');
    });

    test('no resources, resource templates or prompts, as before', async () => {
      const client = await connect({ era });

      expect(recorded['resources/list'].resources).toEqual([]);
      expect(recorded['resources/templates/list'].resourceTemplates).toEqual([]);
      expect(recorded['prompts/list'].prompts).toEqual([]);
      expect((await client.listResources()).resources).toEqual([]);
      expect((await client.listResourceTemplates()).resourceTemplates).toEqual([]);
      expect((await client.listPrompts()).prompts).toEqual([]);
    });
  });
}

test('the tool list is cacheable by every caller: it is the same for everyone', async () => {
  expect(before.modern['tools/list']).toMatchObject({ ttlMs: 60_000, cacheScope: 'private' });
  const client = await connect();
  expect(await client.listTools()).toMatchObject({ ttlMs: 60_000, cacheScope: 'public' });
});
