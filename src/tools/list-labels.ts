import { defineTool } from '../platform/primitives';
import { gmailFailure, gmailFor, signInRequired, summarizeList } from './shared/gmail';
import { ListLabelsInputSchema, ListLabelsOutputSchema } from './shared/schemas';

export const listLabels = defineTool(
  'list_labels',
  {
    title: 'List Labels',
    description:
      'List Gmail labels with ids, names, types, and counts. Use label ids with search_threads and other filters.',
    inputSchema: ListLabelsInputSchema,
    outputSchema: ListLabelsOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async (_args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    try {
      const result = await gmail.listLabels();
      const items = (result.labels ?? []).map((label) => ({
        id: label.id,
        name: label.name,
        type: label.type,
        messageListVisibility: label.messageListVisibility,
        labelListVisibility: label.labelListVisibility,
        messagesTotal: label.messagesTotal,
        messagesUnread: label.messagesUnread,
        threadsTotal: label.threadsTotal,
        threadsUnread: label.threadsUnread,
        color: label.color,
      }));
      const meta = {
        nextSteps: [
          'Use search_threads with labelIds to filter by label.',
          'Use get_thread to read a specific conversation.',
        ],
        hints: ['Label ids are required when filtering by labels.'],
        relatedTools: ['search_threads', 'get_thread', 'get_message'],
      };
      const text = summarizeList({
        subject: 'Labels',
        count: items.length,
        previewLines: items.map((label) => `${label.name} (${label.id})`),
        nextSteps: meta.nextSteps,
        zeroReasonHints: ['Ensure the Gmail account is connected and has labels.'],
      });
      return {
        content: [{ type: 'text', text }],
        structuredContent: ListLabelsOutputSchema.parse({ items, meta }),
      };
    } catch (error) {
      return gmailFailure('list labels', error);
    }
  },
);
