import { afterEach, describe, expect, test } from 'bun:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createGmailClientFactory } from '../../src/services/gmail';
import { tools } from '../../src/tools';
import {
  cleanup,
  connect,
  type FetchRoute,
  fakeFetch,
  memoryLogger,
  signedIn,
  testDeps,
  textOf,
  track,
} from '../helpers';
import { codeFor, loopback, ORIGIN, proxyFixture, redeem, registerNative } from '../oauth/fixture';

afterEach(cleanup);

/** A client for one Google token, with Gmail answered by `route`. */
async function gmailCaller(route: FetchRoute, googleToken = 'google-a') {
  const fetch = fakeFetch(route);
  const deps = testDeps({ gmail: createGmailClientFactory({ logger: memoryLogger(), fetch }) });
  return { client: await connect({ deps, authInfo: signedIn(googleToken) }), fetch };
}

function path(request: Request): string {
  return new URL(request.url).pathname.replace('/gmail/v1/users/me', '');
}

describe('every tool', () => {
  test('asks the user to sign in when there is no Google token', async () => {
    const client = await connect();
    for (const tool of tools) {
      const result = await client.callTool({ name: tool.name, arguments: argumentsFor(tool.name) });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe('Authentication required. Please sign in to Gmail.');
    }
  });
});

describe('through the OAuth proxy, over HTTP', () => {
  async function signIn(f: ReturnType<typeof proxyFixture>): Promise<string> {
    const uri = loopback();
    const client = await registerNative(f, uri);
    const { code } = await codeFor(f, client.client_id, uri);
    return (
      (await (await redeem(f, client.client_id, uri, code)).json()) as { access_token: string }
    ).access_token;
  }

  async function mcpClient(
    f: ReturnType<typeof proxyFixture>,
    token: string,
    era: 'modern' | 'legacy',
  ): Promise<Client> {
    const client = new Client(
      { name: 'test', version: '1.0.0' },
      { versionNegotiation: { mode: era === 'modern' ? 'auto' : 'legacy' } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers);
          headers.set('Host', '127.0.0.1:3000');
          headers.set('Authorization', `Bearer ${token}`);
          const response = await f.app.fetch(new Request(String(url), { ...init, headers }));
          expect(response.headers.has('Mcp-Session-Id')).toBe(false);
          return response;
        },
      }),
    );
    return track(client);
  }

  for (const era of ['modern', 'legacy'] as const) {
    test(`${era}: Gmail sees the user's Google token, never the MCP token`, async () => {
      const f = proxyFixture({
        gmail: (request) =>
          path(request) === '/profile'
            ? Response.json({ emailAddress: 'alice@example.com' })
            : undefined,
      });
      const token = await signIn(f);
      const client = await mcpClient(f, token, era);
      const result = await client.callTool({ name: 'get_profile', arguments: {} });

      expect(result.structuredContent).toEqual({ email: 'alice@example.com' });
      expect(f.gmail.requests.map((request) => request.headers.get('Authorization'))).toEqual([
        'Bearer google-access',
      ]);
      expect(JSON.stringify(result)).not.toContain(token);
    });
  }

  test('an expiring Google token is refreshed before the tool runs', async () => {
    const f = proxyFixture({
      gmail: (request) =>
        request.headers.get('Authorization') === 'Bearer google-fresh'
          ? Response.json({ emailAddress: 'alice@example.com' })
          : Response.json({}, { status: 401 }),
    });
    const token = await signIn(f);
    const record = await f.tokens.getByRsAccess(token);
    if (!record) throw new Error('expected a record');
    await f.tokens.updateByRsRefresh(record.rs_refresh_token, {
      ...record.provider,
      expires_at: Date.now() + 10_000,
    });
    const client = await mcpClient(f, token, 'modern');
    const result = await client.callTool({ name: 'get_profile', arguments: {} });

    expect(result.structuredContent).toEqual({ email: 'alice@example.com' });
    expect(f.google.forms.map((form) => form.get('grant_type'))).toEqual([
      'authorization_code',
      'refresh_token',
    ]);
  });
});

describe('get_profile', () => {
  test('concurrent callers each get their own mailbox', async () => {
    const seen: string[] = [];
    const route: FetchRoute = (request) => {
      const token = request.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
      seen.push(token);
      return Response.json({
        emailAddress: token === 'google-alice' ? 'alice@example.com' : 'bob@example.com',
      });
    };
    const [alice, bob] = await Promise.all([
      gmailCaller(route, 'google-alice'),
      gmailCaller(route, 'google-bob'),
    ]);
    const [aliceResult, bobResult] = await Promise.all([
      alice.client.callTool({ name: 'get_profile', arguments: {} }),
      bob.client.callTool({ name: 'get_profile', arguments: {} }),
    ]);
    expect(aliceResult.structuredContent).toEqual({ email: 'alice@example.com' });
    expect(bobResult.structuredContent).toEqual({ email: 'bob@example.com' });
    expect(seen.sort()).toEqual(['google-alice', 'google-bob']);
  });

  test('cancelling the call aborts the Gmail request', async () => {
    let aborted: () => void = () => {};
    const gmailAborted = new Promise<void>((resolve) => {
      aborted = resolve;
    });
    const { client } = await gmailCaller(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener('abort', () => {
            aborted();
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const controller = new AbortController();
    const pending = client.callTool(
      { name: 'get_profile', arguments: {} },
      { signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow();
    await gmailAborted;
  });

  test('a Gmail failure is told to the model with a hint', async () => {
    const { client } = await gmailCaller(() =>
      Response.json(
        { error: { message: 'Invalid Credentials' } },
        { status: 401, statusText: 'Unauthorized' },
      ),
    );
    const result = await client.callTool({ name: 'get_profile', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'Failed to get profile: Gmail API error: 401 Unauthorized - Invalid Credentials\nHints: Re-authenticate the Gmail connection.',
    );
  });
});

describe('search_threads', () => {
  test('lists threads by their newest message, once each, with label names', async () => {
    const { client } = await gmailCaller((request) => {
      const at = path(request);
      if (at === '/labels') return Response.json({ labels: [{ id: 'INBOX', name: 'Inbox' }] });
      if (at === '/messages') {
        return Response.json({
          messages: [
            { id: 'm3', threadId: 't2' },
            { id: 'm2', threadId: 't1' },
            { id: 'm1', threadId: 't2' },
          ],
        });
      }
      const id = at.split('/').at(-1);
      return Response.json({
        id,
        messages: [
          {
            id: `${id}-m`,
            labelIds: ['INBOX', 'UNREAD'],
            internalDate: '1',
            payload: {
              headers: [
                { name: 'From', value: '"Jane Doe" <jane@example.com>' },
                { name: 'Subject', value: `About ${id}` },
              ],
            },
          },
        ],
      });
    });
    const result = await client.callTool({ name: 'search_threads', arguments: { limit: 3 } });
    const output = result.structuredContent as {
      items: Array<{
        id: string;
        from: string;
        email: string;
        labelNames: string[];
        isUnread: boolean;
      }>;
    };
    expect(output.items.map((item) => item.id)).toEqual(['t2', 't1']);
    expect(output.items[0]).toMatchObject({
      from: 'Jane Doe',
      email: 'jane@example.com',
      labelNames: ['Inbox', 'UNREAD'],
      isUnread: true,
    });
    expect(textOf(result)).toContain('[UNREAD] Jane Doe <jane@example.com>: About t2');
  });
});

describe('modify_thread', () => {
  test('turns actions into label changes for every thread', async () => {
    const { client, fetch } = await gmailCaller(() => Response.json({ id: 'x' }));
    const result = await client.callTool({
      name: 'modify_thread',
      arguments: { threadIds: ['a', 'b'], actions: { archive: true, markRead: true, star: true } },
    });
    expect(result.structuredContent).toMatchObject({
      summary: { total: 2, succeeded: 2, failed: 0 },
      applied: { addLabelIds: ['STARRED'], removeLabelIds: ['INBOX', 'UNREAD'] },
    });
    expect(await fetch.requests[0]?.json()).toEqual({
      addLabelIds: ['STARRED'],
      removeLabelIds: ['INBOX', 'UNREAD'],
    });
  });

  test('refuses conflicting actions before calling Gmail', async () => {
    const { client, fetch } = await gmailCaller(() => undefined);
    const result = await client.callTool({
      name: 'modify_thread',
      arguments: { threadIds: ['a'], actions: { star: true, unstar: true } },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toStartWith('Conflicting actions specified');
    expect(fetch.requests).toHaveLength(0);
  });
});

describe('drafts', () => {
  test('create_draft builds a MIME message in the thread', async () => {
    const { client, fetch } = await gmailCaller(() =>
      Response.json({ id: 'draft-1', message: { id: 'msg-1', threadId: 'thread-1' } }),
    );
    const result = await client.callTool({
      name: 'create_draft',
      arguments: {
        to: ['a@example.com', 'b@example.com'],
        subject: 'Hello',
        text: 'Hi',
        threadId: 'thread-1',
      },
    });
    expect(result.structuredContent).toMatchObject({
      draft: { id: 'draft-1', messageId: 'msg-1', threadId: 'thread-1' },
    });
    const body = (await fetch.requests[0]?.json()) as {
      message: { raw: string; threadId: string };
    };
    expect(body.message.threadId).toBe('thread-1');
    expect(Buffer.from(body.message.raw, 'base64url').toString()).toBe(
      'To: a@example.com, b@example.com\r\nSubject: Hello\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: 7bit\r\n\r\nHi',
    );
  });

  test('create_draft needs a recipient', async () => {
    const { client } = await gmailCaller(() => undefined);
    const result = await client.callTool({
      name: 'create_draft',
      arguments: { raw: '   ', subject: 'x' },
    });
    expect(result.isError).toBe(true);
  });

  test('send_draft without new content sends the draft as it is', async () => {
    const { client, fetch } = await gmailCaller(() =>
      Response.json({
        id: 'sent-1',
        threadId: 'thread-1',
        payload: { headers: [{ name: 'Subject', value: 'Hi' }] },
      }),
    );
    const result = await client.callTool({ name: 'send_draft', arguments: { draftId: 'draft-1' } });
    expect(textOf(result)).toBe('Draft sent.\nMessage ID: sent-1\nSubject: Hi');
    expect(await fetch.requests[0]?.json()).toEqual({ id: 'draft-1' });
  });
});

/** Arguments each tool accepts, so the call reaches the handler. */
function argumentsFor(name: string): Record<string, unknown> {
  switch (name) {
    case 'modify_thread':
      return { threadIds: ['t'], actions: { archive: true } };
    case 'get_thread':
      return { threadId: 't' };
    case 'get_message':
      return { messageId: 'm' };
    case 'create_draft':
      return { to: 'a@example.com' };
    case 'update_draft':
    case 'send_draft':
      return { draftId: 'd' };
    default:
      return {};
  }
}
