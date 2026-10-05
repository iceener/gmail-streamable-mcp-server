import { defineTool, toolError } from '../platform/primitives';
import { composeRaw } from './shared/compose';
import { gmailFailure, gmailFor, signInRequired, withHints } from './shared/gmail';
import { UpdateDraftInputSchema, UpdateDraftOutputSchema } from './shared/schemas';

export const updateDraft = defineTool(
  'update_draft',
  {
    title: 'Update Draft',
    description:
      'Replace a draft message by draftId. Accepts raw or structured fields and returns updated draft metadata.',
    inputSchema: UpdateDraftInputSchema,
    outputSchema: UpdateDraftOutputSchema,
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
      const result = await gmail.updateDraft({
        draftId: args.draftId,
        raw,
        threadId: args.threadId,
      });
      const draft = {
        id: result.id,
        messageId: result.message?.id,
        threadId: result.message?.threadId,
        snippet: result.message?.snippet,
        labelIds: result.message?.labelIds,
      };
      const structured = UpdateDraftOutputSchema.parse({
        draft,
        meta: {
          nextSteps: ['Use send_draft to send the updated draft.'],
          hints: ['Updating a draft replaces its underlying message.'],
          relatedTools: ['send_draft', 'create_draft'],
        },
      });
      return {
        content: [{ type: 'text', text: `Draft updated.\nDraft ID: ${draft.id}` }],
        structuredContent: structured,
      };
    } catch (failure) {
      return gmailFailure('update draft', failure);
    }
  },
);
