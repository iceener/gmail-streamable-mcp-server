import { fromBase64Url, toBase64Url } from '../oauth/encoding';
import type { GmailHeader, GmailMessage, GmailMessagePayload } from './gmail';

/** Reading and writing Gmail messages: MIME, headers, bodies and web links. */

export interface ComposeMessageInput {
  from?: string | undefined;
  to?: string[] | undefined;
  cc?: string[] | undefined;
  bcc?: string[] | undefined;
  replyTo?: string[] | undefined;
  subject?: string | undefined;
  text?: string | undefined;
  html?: string | undefined;
  inReplyTo?: string | undefined;
  references?: string[] | undefined;
}

export interface ParsedHeaders {
  subject?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  cc?: string | undefined;
  bcc?: string | undefined;
  replyTo?: string | undefined;
  date?: string | undefined;
  messageId?: string | undefined;
  inReplyTo?: string | undefined;
  references?: string | undefined;
}

export interface NormalizedMessage {
  id: string;
  threadId?: string | undefined;
  historyId?: string | undefined;
  labelIds?: string[] | undefined;
  snippet?: string | undefined;
  internalDate?: string | undefined;
  sizeEstimate?: number | undefined;
  webUrl?: string | undefined;
  headers?: ParsedHeaders | undefined;
  rawHeaders?: GmailHeader[] | undefined;
  body?: { text?: string | undefined; html?: string | undefined; raw?: string } | undefined;
}

const GMAIL_WEB_BASE = 'https://mail.google.com/mail/u/0/#';

export function buildGmailThreadUrl(threadId?: string): string | undefined {
  return threadId ? `${GMAIL_WEB_BASE}all/${encodeURIComponent(threadId)}` : undefined;
}

function buildGmailWebUrl(threadId?: string, messageId?: string): string | undefined {
  return buildGmailThreadUrl(threadId) ?? buildGmailThreadUrl(messageId);
}

/** Next steps for the model, read from a Gmail API error message. */
export function getGmailErrorHints(message: string): string[] {
  const lower = message.toLowerCase();
  const hints: string[] = [];
  if (lower.includes('401') || lower.includes('invalid credentials')) {
    hints.push('Re-authenticate the Gmail connection.');
  }
  if (lower.includes('403') || lower.includes('insufficientpermissions')) {
    hints.push('Check OAuth scopes and re-authenticate if scopes changed.');
  }
  if (lower.includes('404') || lower.includes('notfound')) {
    hints.push('Verify the threadId/messageId/draftId exists and belongs to the user.');
  }
  if (lower.includes('429') || lower.includes('ratelimit')) {
    hints.push('Retry with exponential backoff.');
  }
  if (lower.includes('400') || lower.includes('invalidargument')) {
    hints.push('Check query syntax, labelIds, or raw RFC 2822 formatting.');
  }
  return hints;
}

/** Shorten to `maxLength` characters (not UTF-16 units), ending with "...". */
export function truncate(text: string, maxLength = 100): string {
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 3).join('')}...`;
}

export function normalizeAddressList(input?: string | string[]): string[] {
  if (!input) return [];
  return Array.isArray(input) ? input.filter(Boolean) : [input];
}

function buildMimeMessage(input: ComposeMessageInput): string {
  const headers: string[] = [];
  if (input.from) headers.push(`From: ${input.from}`);
  if (input.to?.length) headers.push(`To: ${input.to.join(', ')}`);
  if (input.cc?.length) headers.push(`Cc: ${input.cc.join(', ')}`);
  if (input.bcc?.length) headers.push(`Bcc: ${input.bcc.join(', ')}`);
  if (input.replyTo?.length) headers.push(`Reply-To: ${input.replyTo.join(', ')}`);
  if (input.subject) headers.push(`Subject: ${input.subject}`);
  if (input.inReplyTo) headers.push(`In-Reply-To: ${input.inReplyTo}`);
  if (input.references?.length) headers.push(`References: ${input.references.join(' ')}`);
  headers.push('MIME-Version: 1.0');

  const hasText = typeof input.text === 'string' && input.text.length > 0;
  const hasHtml = typeof input.html === 'string' && input.html.length > 0;

  if (hasText && hasHtml) {
    const boundary = `mcp_boundary_${Math.random().toString(36).slice(2)}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    const body = [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      input.text ?? '',
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      input.html ?? '',
      '',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    return `${headers.join('\r\n')}\r\n\r\n${body}`;
  }

  headers.push(`Content-Type: ${hasHtml ? 'text/html' : 'text/plain'}; charset="UTF-8"`);
  headers.push('Content-Transfer-Encoding: 7bit');
  const bodyText = hasHtml ? input.html : (input.text ?? '');
  return `${headers.join('\r\n')}\r\n\r\n${bodyText}`;
}

/** An RFC 2822 message, base64url-encoded as the Gmail API's `raw` field expects. */
export function encodeMimeMessage(input: ComposeMessageInput): string {
  return toBase64Url(new TextEncoder().encode(buildMimeMessage(input)));
}

function decodeMessageBody(data?: string, maxChars?: number): string | undefined {
  if (!data) return undefined;
  try {
    const decoded = new TextDecoder().decode(fromBase64Url(data));
    return typeof maxChars === 'number' ? truncate(decoded, maxChars) : decoded;
  } catch {
    return undefined;
  }
}

export function pickHeader(headers: GmailHeader[] | undefined, name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers?.find((header) => header.name.toLowerCase() === lower)?.value;
}

/** `"Jane Doe" <jane@example.com>` → `Jane Doe`; a bare address stays as it is. */
export function extractDisplayName(from: string | undefined): string | undefined {
  if (!from) return undefined;
  const match = from.match(/^"?([^"<]+)"?\s*<.+>$/);
  if (match?.[1]) return match[1].trim();
  if (from.startsWith('<') && from.endsWith('>')) return from.slice(1, -1);
  return from;
}

/** The address in a From or To header, if there is one. */
export function extractEmail(from: string | undefined): string | undefined {
  if (!from) return undefined;
  const bracketed = from.match(/<([^>]+)>/);
  if (bracketed?.[1]) return bracketed[1].trim();
  if (from.includes('@') && !from.includes('<')) return from.trim();
  return undefined;
}

function extractHeaders(headers?: GmailHeader[]): {
  rawHeaders: GmailHeader[];
  parsed: ParsedHeaders;
} {
  const raw = headers ?? [];
  return {
    rawHeaders: raw,
    parsed: {
      subject: pickHeader(raw, 'Subject'),
      from: pickHeader(raw, 'From'),
      to: pickHeader(raw, 'To'),
      cc: pickHeader(raw, 'Cc'),
      bcc: pickHeader(raw, 'Bcc'),
      replyTo: pickHeader(raw, 'Reply-To'),
      date: pickHeader(raw, 'Date'),
      messageId: pickHeader(raw, 'Message-Id') ?? pickHeader(raw, 'Message-ID'),
      inReplyTo: pickHeader(raw, 'In-Reply-To'),
      references: pickHeader(raw, 'References'),
    },
  };
}

function extractBodies(
  payload?: GmailMessagePayload,
  maxBodyChars?: number,
): { text?: string | undefined; html?: string | undefined } {
  if (!payload) return {};
  let text: string | undefined;
  let html: string | undefined;
  const visit = (part: GmailMessagePayload | undefined): void => {
    if (!part) return;
    const mimeType = part.mimeType ?? '';
    if (mimeType === 'text/plain' && !text) text = decodeMessageBody(part.body?.data, maxBodyChars);
    if (mimeType === 'text/html' && !html) html = decodeMessageBody(part.body?.data, maxBodyChars);
    for (const child of part.parts ?? []) {
      if (text && html) break;
      visit(child);
    }
  };
  visit(payload);
  return { text, html };
}

/** A message in the shape tools return: parsed headers, and bodies when asked for. */
export function normalizeMessage(
  message: GmailMessage,
  options: { includeBody?: boolean; maxBodyChars?: number; includeRaw?: boolean } = {},
): NormalizedMessage {
  const { includeBody = false, maxBodyChars, includeRaw = false } = options;
  const { rawHeaders, parsed } = extractHeaders(message.payload?.headers);
  const body = includeBody ? extractBodies(message.payload, maxBodyChars) : {};
  return {
    id: message.id,
    threadId: message.threadId,
    historyId: message.historyId,
    labelIds: message.labelIds,
    snippet: message.snippet,
    internalDate: message.internalDate,
    sizeEstimate: message.sizeEstimate,
    webUrl: buildGmailWebUrl(message.threadId, message.id),
    headers: Object.keys(parsed).length > 0 ? parsed : undefined,
    rawHeaders: rawHeaders.length > 0 ? rawHeaders : undefined,
    body:
      includeBody || includeRaw
        ? { ...body, ...(includeRaw && message.raw ? { raw: message.raw } : {}) }
        : undefined,
  };
}
