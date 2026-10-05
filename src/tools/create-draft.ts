import { defineTool, toolError } from '../platform/primitives';
import { composeRaw } from './shared/compose';
import { gmailFailure, gmailFor, signInRequired, withHints } from './shared/gmail';
import { CreateDraftInputSchema, CreateDraftOutputSchema } from './shared/schemas';

export const createDraft = defineTool(
  'create_draft',
  {
    title: 'Create Draft',
    description:
      'Create a draft. For replies: ALWAYS include threadId (from search_threads) to keep draft in conversation. Use email addresses from search results, not guesses. Requires at least one recipient (to/cc/bcc).',
    inputSchema: CreateDraftInputSchema,
    outputSchema: CreateDraftOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const { raw, error } = composeRaw(args);
    if (!raw) {
      return toolError(
        withHints(error ?? 'Draft content is required.', [
          'Provide raw RFC 2822 or at least one recipient with text/html content.',
        ]),
      );
    }
    try {
      const result = await gmail.createDraft({ raw, threadId: args.threadId });
      const draft = {
        id: result.id,
        messageId: result.message?.id,
        threadId: result.message?.threadId,
        snippet: result.message?.snippet,
        labelIds: result.message?.labelIds,
      };
      const structured = CreateDraftOutputSchema.parse({
        draft,
        meta: {
          nextSteps: ['Use update_draft to modify the draft.', 'Use send_draft to send it.'],
          hints: [
            'Provide text and html to create a multipart/alternative email.',
            'Use threadId to keep the draft in the same conversation.',
          ],
          relatedTools: ['update_draft', 'send_draft'],
        },
      });
      const subject = args.subject ? `Subject: ${args.subject}` : 'Draft created.';
      return {
        content: [{ type: 'text', text: `${subject}\nDraft ID: ${draft.id}` }],
        structuredContent: structured,
      };
    } catch (failure) {
      return gmailFailure('create draft', failure);
    }
  },
);
