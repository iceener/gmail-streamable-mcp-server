import { defineTool } from '../platform/primitives';
import type { GmailMessage } from '../services/gmail';
import {
  buildGmailThreadUrl,
  extractDisplayName,
  extractEmail,
  pickHeader,
  truncate,
} from '../services/gmail-messages';
import { gmailFailure, gmailFor, signInRequired, summarizeList } from './shared/gmail';
import {
  SearchThreadsInputSchema,
  SearchThreadsOutputSchema,
  type ThreadListItem,
} from './shared/schemas';

export const searchThreads = defineTool(
  'search_threads',
  {
    title: 'Search Threads',
    description:
      'Search threads by Gmail query and/or labelIds. Results ordered by newest MESSAGE (not thread creation). For latest email: use limit=1 with no query. Returns subject, sender, Date header, internalDate, labelIds + label names, message count, unread status, and web links. Use get_thread to read full message bodies.',
    inputSchema: SearchThreadsInputSchema,
    outputSchema: SearchThreadsOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const limit = args.limit ?? 25;

    try {
      const hints: string[] = [];
      let labelNameById: Map<string, string> | undefined;
      try {
        const { labels } = await gmail.listLabels();
        labelNameById = new Map(labels.map((label) => [label.id, label.name]));
      } catch {
        hints.push('Label names unavailable; use list_labels to resolve labelIds.');
      }

      // Messages are listed newest first, so the newest message wins even in an old thread.
      const result = await gmail.listMessages({
        q: args.query,
        labelIds: args.labelIds,
        includeSpamTrash: args.includeSpamTrash,
        maxResults: limit,
        pageToken: args.cursor,
      });
      const threadIds = [...new Set((result.messages ?? []).map((message) => message.threadId))];
      const threads = await Promise.all(
        threadIds.map((id) =>
          gmail.getThread({ id, format: 'metadata', metadataHeaders: ['Subject', 'From', 'Date'] }),
        ),
      );
      const items: ThreadListItem[] = threads.map((thread) => ({
        id: thread.id,
        ...summarizeThread(thread.messages, labelNameById),
        webUrl: buildGmailThreadUrl(thread.id),
      }));

      const nextCursor = result.nextPageToken;
      const nextSteps = [
        ...(nextCursor ? [`Call again with cursor="${nextCursor}" to fetch more.`] : []),
        ...(items[0]?.id
          ? [`Use get_thread with threadId="${items[0].id}" to read full conversation.`]
          : []),
      ];
      const zeroReasonHints: string[] = [];
      if (items.length === 0) {
        if (args.labelIds?.length) {
          zeroReasonHints.push('Verify labelIds with list_labels or remove label filters.');
        }
        zeroReasonHints.push(
          args.query
            ? 'Try a simpler query or remove constraints.'
            : 'Add a Gmail query like "from:someone is:unread".',
        );
        if (!args.includeSpamTrash) {
          zeroReasonHints.push('Set includeSpamTrash=true to broaden results.');
        }
      }

      const structured = SearchThreadsOutputSchema.parse({
        query: {
          query: args.query,
          labelIds: args.labelIds,
          includeSpamTrash: args.includeSpamTrash,
          limit,
        },
        items,
        pagination: {
          hasMore: Boolean(nextCursor),
          nextCursor,
          itemsReturned: items.length,
          limit,
        },
        meta: {
          nextSteps,
          hints:
            zeroReasonHints.length > 0 ? zeroReasonHints : hints.length > 0 ? hints : undefined,
          relatedTools: ['get_thread', 'get_message', 'create_draft'],
        },
      });

      const previewLines = items.map((thread) => {
        const unread = thread.isUnread ? '[UNREAD] ' : '';
        const from = thread.from ? truncate(thread.from, 25) : '(unknown)';
        const email = thread.email ? ` <${truncate(thread.email, 25)}>` : '';
        const subject = thread.subject ? truncate(thread.subject, 40) : '(no subject)';
        const count = thread.messageCount ? ` (${thread.messageCount})` : '';
        const date = thread.date ? `date="${thread.date}"` : 'date=missing';
        const internalDate = thread.internalDate
          ? `internalDate=${thread.internalDate}`
          : 'internalDate=missing';
        return `${unread}${from}${email}: ${subject}${count} [${thread.id}] ${date} ${internalDate} ${labelPreview(thread)}`;
      });
      const text = summarizeList({
        subject: 'Threads',
        count: items.length,
        limit,
        nextCursor,
        previewLines,
        zeroReasonHints,
        nextSteps,
      });
      return { content: [{ type: 'text', text }], structuredContent: structured };
    } catch (error) {
      return gmailFailure('search threads', error);
    }
  },
);

/** What the newest message of a thread says about it. */
function summarizeThread(
  messages: GmailMessage[] | undefined,
  labelNameById: Map<string, string> | undefined,
): Omit<ThreadListItem, 'id' | 'webUrl'> {
  const latest = messages?.length
    ? messages.reduce((newest, message) =>
        Number(message.internalDate ?? Number.NEGATIVE_INFINITY) >
        Number(newest.internalDate ?? Number.NEGATIVE_INFINITY)
          ? message
          : newest,
      )
    : undefined;
  const headers = latest?.payload?.headers;
  const fromHeader = pickHeader(headers, 'From');
  const labelIds = [...new Set(messages?.flatMap((message) => message.labelIds ?? []) ?? [])];
  const labelNames =
    labelNameById && labelIds.length > 0
      ? labelIds.map((labelId) => labelNameById.get(labelId) ?? labelId)
      : undefined;
  return {
    subject: pickHeader(headers, 'Subject'),
    from: extractDisplayName(fromHeader) ?? fromHeader,
    email: extractEmail(fromHeader),
    date: pickHeader(headers, 'Date'),
    internalDate: latest?.internalDate,
    snippet: latest?.snippet,
    messageCount: messages?.length,
    isUnread: Boolean(messages?.some((message) => message.labelIds?.includes('UNREAD'))),
    labelIds: labelIds.length > 0 ? labelIds : undefined,
    labelNames,
  };
}

function labelPreview(thread: ThreadListItem): string {
  const labelIds = thread.labelIds ?? [];
  const labelNames = thread.labelNames ?? [];
  if (labelIds.length === 0 && labelNames.length === 0) return 'labels=none';
  const names = labelNames.length > 0 ? `labels=${labelNames.join(',')}` : undefined;
  const ids = labelIds.length > 0 ? `labelIds=${labelIds.join(',')}` : undefined;
  return [names, ids].filter(Boolean).join(' ');
}
