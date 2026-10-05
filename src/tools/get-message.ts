import { defineTool } from '../platform/primitives';
import { normalizeMessage } from '../services/gmail-messages';
import { gmailFailure, gmailFor, signInRequired } from './shared/gmail';
import { GetMessageInputSchema, GetMessageOutputSchema } from './shared/schemas';

export const getMessage = defineTool(
  'get_message',
  {
    title: 'Get Message',
    description:
      'Fetch a single message by id. Use format to control headers/body and return a web link when available.',
    inputSchema: GetMessageInputSchema,
    outputSchema: GetMessageOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const format = args.format ?? 'metadata';
    try {
      const message = await gmail.getMessage({
        id: args.messageId,
        format,
        metadataHeaders: args.metadataHeaders,
      });
      const normalized = normalizeMessage(message, {
        includeBody: format === 'full',
        includeRaw: format === 'raw',
        maxBodyChars: args.maxBodyChars ?? 20000,
      });
      const structured = GetMessageOutputSchema.parse({
        message: normalized,
        meta: {
          nextSteps: normalized.threadId
            ? [`Use get_thread with threadId="${normalized.threadId}".`]
            : ['Use get_thread to read the full conversation.'],
          hints: [
            'Use format="full" to include bodies, or format="metadata" for headers only.',
            'Use metadataHeaders to return a subset of headers.',
            'Use maxBodyChars to cap large bodies when format="full".',
          ],
          relatedTools: ['search_threads', 'get_thread'],
        },
      });
      const subject = normalized.headers?.subject ?? '(no subject)';
      const from = normalized.headers?.from ?? '(unknown sender)';
      const snippet = normalized.snippet ?? '';
      return {
        content: [
          {
            type: 'text',
            text: `Message ${normalized.id}: ${subject} - ${from}${snippet ? `\n${snippet}` : ''}`,
          },
        ],
        structuredContent: structured,
      };
    } catch (error) {
      return gmailFailure('get message', error);
    }
  },
);
