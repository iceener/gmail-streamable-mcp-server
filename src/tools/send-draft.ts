import { defineTool, toolError } from '../platform/primitives';
import { normalizeMessage } from '../services/gmail-messages';
import { composeRawIfProvided } from './shared/compose';
import { gmailFailure, gmailFor, signInRequired, withHints } from './shared/gmail';
import { SendDraftInputSchema, SendDraftOutputSchema } from './shared/schemas';

export const sendDraft = defineTool(
  'send_draft',
  {
    title: 'Send Draft',
    description:
      'Send a draft by draftId. Optionally replace contents before sending. Returns sent message metadata.',
    inputSchema: SendDraftInputSchema,
    outputSchema: SendDraftOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const { raw, error } = composeRawIfProvided(args);
    if (error) {
      return toolError(
        withHints(error, [
          'If updating before send, include raw RFC 2822 or at least one recipient with text/html content.',
        ]),
      );
    }
    try {
      const message = await gmail.sendDraft({
        draftId: args.draftId,
        raw,
        threadId: args.threadId,
      });
      const sent = normalizeMessage(message, { includeBody: false });
      const structured = SendDraftOutputSchema.parse({
        sent,
        meta: {
          nextSteps: sent.threadId
            ? [`Use get_thread with threadId="${sent.threadId}".`]
            : ['Use get_thread to verify the sent message in the thread.'],
          hints: ['Sending deletes the draft and creates a new SENT message.'],
          relatedTools: ['get_thread', 'search_threads'],
        },
      });
      const subject = sent.headers?.subject ?? '(no subject)';
      return {
        content: [
          { type: 'text', text: `Draft sent.\nMessage ID: ${sent.id}\nSubject: ${subject}` },
        ],
        structuredContent: structured,
      };
    } catch (failure) {
      return gmailFailure('send draft', failure);
    }
  },
);
