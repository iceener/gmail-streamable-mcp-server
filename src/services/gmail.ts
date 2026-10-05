import type { Logger } from '../platform/logger';

/**
 * Gmail API client (https://developers.google.com/gmail/api/reference/rest). It acts with the
 * user's Google access token, which the OAuth proxy resolved for this request; never with the
 * client's own MCP token. Failures throw `Error('Gmail API error: <status> <text> - <message>
 * (<reason>)')`; tools turn that message into hints for the model.
 */
export const GMAIL_API_BASE = 'https://www.googleapis.com/gmail/v1';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessagePayload {
  mimeType?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailMessagePayload[];
}

export interface GmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  sizeEstimate?: number;
  payload?: GmailMessagePayload;
  raw?: string;
}

export interface GmailProfile {
  emailAddress: string;
  messagesTotal?: number;
  threadsTotal?: number;
  historyId?: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type?: string;
  messageListVisibility?: string;
  labelListVisibility?: string;
  messagesTotal?: number;
  messagesUnread?: number;
  threadsTotal?: number;
  threadsUnread?: number;
  color?: { textColor?: string; backgroundColor?: string };
}

export interface GmailThread {
  id: string;
  historyId?: string;
  messages?: GmailMessage[];
}

export interface ListParams {
  q?: string | undefined;
  labelIds?: string[] | undefined;
  includeSpamTrash?: boolean | undefined;
  maxResults?: number | undefined;
  pageToken?: string | undefined;
}

export interface GetParams {
  id: string;
  format?: 'minimal' | 'metadata' | 'full' | 'raw' | undefined;
  metadataHeaders?: string[] | undefined;
}

export interface DraftParams {
  raw: string;
  threadId?: string | undefined;
}

export interface GmailClientOptions {
  logger: Logger;
  /** Injected in tests. Defaults to the runtime's `fetch`. */
  fetch?: typeof fetch;
}

/** A client for one request: the user's access token and the call's cancellation signal. */
export type GmailClientFactory = (accessToken: string, signal: AbortSignal) => GmailClient;

export function createGmailClientFactory(options: GmailClientOptions): GmailClientFactory {
  return (accessToken, signal) => new GmailClient(accessToken, signal, options);
}

const USER = '/users/me';

export class GmailClient {
  constructor(
    private readonly accessToken: string,
    private readonly signal: AbortSignal | undefined,
    private readonly options: GmailClientOptions,
  ) {}

  getProfile(): Promise<GmailProfile> {
    return this.request(`${USER}/profile`);
  }

  listLabels(): Promise<{ labels: GmailLabel[] }> {
    return this.request(`${USER}/labels`);
  }

  listThreads(params: ListParams): Promise<{
    threads?: Array<{ id: string; snippet?: string; historyId?: string }>;
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }> {
    return this.request(`${USER}/threads${listQuery(params)}`);
  }

  /** Messages, newest first by `internalDate`: finds the newest message even in an old thread. */
  listMessages(params: ListParams): Promise<{
    messages?: Array<{ id: string; threadId: string }>;
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }> {
    return this.request(`${USER}/messages${listQuery(params)}`);
  }

  getThread(params: GetParams): Promise<GmailThread> {
    return this.request(`${USER}/threads/${encodeURIComponent(params.id)}${getQuery(params)}`);
  }

  getMessage(params: GetParams): Promise<GmailMessage> {
    return this.request(`${USER}/messages/${encodeURIComponent(params.id)}${getQuery(params)}`);
  }

  modifyThread(params: {
    threadId: string;
    addLabelIds?: string[];
    removeLabelIds?: string[];
  }): Promise<GmailThread> {
    const body: Record<string, unknown> = {};
    if (params.addLabelIds?.length) body.addLabelIds = params.addLabelIds;
    if (params.removeLabelIds?.length) body.removeLabelIds = params.removeLabelIds;
    return this.request(`${USER}/threads/${encodeURIComponent(params.threadId)}/modify`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  createDraft(params: DraftParams): Promise<{ id: string; message?: GmailMessage }> {
    return this.request(`${USER}/drafts`, {
      method: 'POST',
      body: JSON.stringify({ message: draftMessage(params) }),
    });
  }

  updateDraft(
    params: DraftParams & { draftId: string },
  ): Promise<{ id: string; message?: GmailMessage }> {
    return this.request(`${USER}/drafts/${encodeURIComponent(params.draftId)}`, {
      method: 'PUT',
      body: JSON.stringify({ id: params.draftId, message: draftMessage(params) }),
    });
  }

  /** Send a draft, replacing its message first when `raw` is given. */
  sendDraft(params: {
    draftId: string;
    raw?: string | undefined;
    threadId?: string | undefined;
  }): Promise<GmailMessage> {
    const body: Record<string, unknown> = { id: params.draftId };
    if (params.raw) body.message = draftMessage({ raw: params.raw, threadId: params.threadId });
    return this.request(`${USER}/drafts/send`, { method: 'POST', body: JSON.stringify(body) });
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const fetchImpl = this.options.fetch ?? fetch;
    try {
      const response = await fetchImpl(`${GMAIL_API_BASE}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        ...(this.signal && { signal: this.signal }),
      });
      if (!response.ok) throw new Error(await describeFailure(response));
      if (response.status === 204) return {} as T;
      return (await response.json()) as T;
    } catch (error) {
      if (!this.signal?.aborted) {
        // The path only: queries carry the user's search terms.
        this.options.logger.warning('Gmail request failed', {
          method: init.method ?? 'GET',
          path: path.split('?')[0],
          error,
        });
      }
      throw error;
    }
  }
}

function listQuery(params: ListParams): string {
  const query = new URLSearchParams();
  if (params.q) query.set('q', params.q);
  if (params.includeSpamTrash !== undefined) {
    query.set('includeSpamTrash', String(params.includeSpamTrash));
  }
  if (params.maxResults) query.set('maxResults', String(params.maxResults));
  if (params.pageToken) query.set('pageToken', params.pageToken);
  for (const labelId of params.labelIds ?? []) query.append('labelIds', labelId);
  const text = query.toString();
  return text ? `?${text}` : '';
}

function getQuery(params: GetParams): string {
  const query = new URLSearchParams();
  if (params.format) query.set('format', params.format);
  for (const header of params.metadataHeaders ?? []) query.append('metadataHeaders', header);
  const text = query.toString();
  return text ? `?${text}` : '';
}

function draftMessage(params: DraftParams): Record<string, string> {
  return { raw: params.raw, ...(params.threadId && { threadId: params.threadId }) };
}

async function describeFailure(response: Response): Promise<string> {
  let message = `Gmail API error: ${response.status} ${response.statusText}`;
  try {
    const data = (await response.json()) as {
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    };
    if (data.error?.message) message += ` - ${data.error.message}`;
    const reason = data.error?.errors?.[0]?.reason;
    if (reason) message += ` (${reason})`;
  } catch {
    // Not JSON: the status line is all there is.
  }
  return message;
}
