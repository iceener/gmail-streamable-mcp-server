import { describe, expect, test } from 'bun:test';
import { GmailClient } from '../../src/services/gmail';
import { fakeFetch, type LogEntry, memoryLogger } from '../helpers';

function client(
  route: Parameters<typeof fakeFetch>[0],
  logs: LogEntry[] = [],
  signal?: AbortSignal,
) {
  const fetch = fakeFetch(route);
  return {
    fetch,
    gmail: new GmailClient('gmail-provider-token', signal, { logger: memoryLogger(logs), fetch }),
  };
}

describe('Gmail API client', () => {
  test('every method keeps its URL, method, body and the user’s Google token', async () => {
    const { fetch, gmail } = client(() =>
      Response.json({ emailAddress: 'user@example.com', labels: [], id: 'result-id' }),
    );
    await gmail.getProfile();
    await gmail.listLabels();
    await gmail.listThreads({
      q: 'is:unread',
      labelIds: ['INBOX', 'STARRED'],
      includeSpamTrash: true,
      maxResults: 25,
      pageToken: 'thread-cursor',
    });
    await gmail.listMessages({
      q: 'from:alice',
      labelIds: ['SENT'],
      includeSpamTrash: false,
      maxResults: 10,
      pageToken: 'message-cursor',
    });
    await gmail.getThread({
      id: 'thread/id',
      format: 'metadata',
      metadataHeaders: ['Subject', 'From'],
    });
    await gmail.getMessage({ id: 'message/id', format: 'full', metadataHeaders: ['Date'] });
    await gmail.modifyThread({
      threadId: 'thread/id',
      addLabelIds: ['STARRED'],
      removeLabelIds: ['UNREAD'],
    });
    await gmail.createDraft({ raw: 'raw-create', threadId: 'thread-id' });
    await gmail.updateDraft({ draftId: 'draft/id', raw: 'raw-update', threadId: 'thread-id' });
    await gmail.sendDraft({ draftId: 'draft-id', raw: 'raw-send', threadId: 'thread-id' });

    const base = 'https://www.googleapis.com/gmail/v1/users/me';
    expect(fetch.requests.map(({ url, method }) => ({ url, method }))).toEqual([
      { url: `${base}/profile`, method: 'GET' },
      { url: `${base}/labels`, method: 'GET' },
      {
        url: `${base}/threads?q=is%3Aunread&includeSpamTrash=true&maxResults=25&pageToken=thread-cursor&labelIds=INBOX&labelIds=STARRED`,
        method: 'GET',
      },
      {
        url: `${base}/messages?q=from%3Aalice&includeSpamTrash=false&maxResults=10&pageToken=message-cursor&labelIds=SENT`,
        method: 'GET',
      },
      {
        url: `${base}/threads/thread%2Fid?format=metadata&metadataHeaders=Subject&metadataHeaders=From`,
        method: 'GET',
      },
      { url: `${base}/messages/message%2Fid?format=full&metadataHeaders=Date`, method: 'GET' },
      { url: `${base}/threads/thread%2Fid/modify`, method: 'POST' },
      { url: `${base}/drafts`, method: 'POST' },
      { url: `${base}/drafts/draft%2Fid`, method: 'PUT' },
      { url: `${base}/drafts/send`, method: 'POST' },
    ]);
    for (const request of fetch.requests) {
      expect(request.headers.get('Authorization')).toBe('Bearer gmail-provider-token');
    }
    const bodies = await Promise.all(fetch.requests.slice(6).map((request) => request.json()));
    expect(bodies).toEqual([
      { addLabelIds: ['STARRED'], removeLabelIds: ['UNREAD'] },
      { message: { raw: 'raw-create', threadId: 'thread-id' } },
      { id: 'draft/id', message: { raw: 'raw-update', threadId: 'thread-id' } },
      { id: 'draft-id', message: { raw: 'raw-send', threadId: 'thread-id' } },
    ]);
  });

  test('Gmail’s error details reach the tool; the search terms stay out of the log', async () => {
    const logs: LogEntry[] = [];
    const { gmail } = client(
      () =>
        Response.json(
          { error: { message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } },
          { status: 401, statusText: 'Unauthorized' },
        ),
      logs,
    );
    await expect(gmail.listThreads({ q: 'from:secret-person' })).rejects.toThrow(
      'Gmail API error: 401 Unauthorized - Invalid Credentials (authError)',
    );
    expect(logs).toEqual([
      expect.objectContaining({
        level: 'warning',
        fields: expect.objectContaining({ path: '/users/me/threads' }),
      }),
    ]);
    expect(JSON.stringify(logs)).not.toContain('secret-person');
  });

  test('the call’s signal reaches the request', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const { gmail } = client(
      (request) => {
        seen = request.signal;
        return Response.json({ emailAddress: 'a@example.com' });
      },
      [],
      controller.signal,
    );
    await gmail.getProfile();
    controller.abort();
    expect(seen?.aborted).toBe(true);
  });
});
