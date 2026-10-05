import { defineTool } from '../platform/primitives';
import { buildGmailThreadUrl, normalizeMessage } from '../services/gmail-messages';
import { gmailFailure, gmailFor, signInRequired, summarizeList } from './shared/gmail';
import { GetThreadInputSchema, GetThreadOutputSchema } from './shared/schemas';

export const getThread = defineTool(
  'get_thread',
  {
    title: 'Get Thread',
    description:
      'Fetch a thread by id with ordered messages and a thread web link. Use format to control bodies, and message ids for get_message.',
    inputSchema: GetThreadInputSchema,
    outputSchema: GetThreadOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const format = args.format ?? 'metadata';
    try {
      const thread = await gmail.getThread({
        id: args.threadId,
        format,
        metadataHeaders: args.metadataHeaders,
      });
      const messages = (thread.messages ?? []).map((message) =>
        normalizeMessage(message, {
          includeBody: format === 'full',
          includeRaw: format === 'raw',
          maxBodyChars: args.maxBodyChars ?? 20000,
        }),
      );
      const labelIds = Array.from(new Set(messages.flatMap((message) => message.labelIds ?? [])));
      const nextSteps = [
        ...(messages[0]?.id ? [`Use get_message with messageId="${messages[0].id}".`] : []),
        'Use search_threads to find related conversations.',
      ];
      const structured = GetThreadOutputSchema.parse({
        thread: {
          id: thread.id,
          historyId: thread.historyId,
          messageCount: messages.length,
          labelIds: labelIds.length > 0 ? labelIds : undefined,
          webUrl: buildGmailThreadUrl(thread.id),
          messages,
        },
        meta: {
          nextSteps,
          hints: [
            'Use format="full" to include bodies, or format="metadata" for headers only.',
            'Use metadataHeaders to return a subset of headers.',
            'Use maxBodyChars to cap large bodies when format="full".',
            'Web links use /u/0 by default; change the account index if needed.',
          ],
          relatedTools: ['get_message', 'search_threads', 'list_labels'],
        },
      });
      const text = summarizeList({
        subject: `Thread ${thread.id}`,
        count: messages.length,
        previewLines: messages.slice(0, 5).map((message) => {
          const subject = message.headers?.subject ?? '(no subject)';
          const from = message.headers?.from ?? '(unknown sender)';
          return `${message.id}: ${subject} - ${from}`;
        }),
        nextSteps,
      });
      return { content: [{ type: 'text', text }], structuredContent: structured };
    } catch (error) {
      return gmailFailure('get thread', error);
    }
  },
);
