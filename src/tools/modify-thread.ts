import { defineTool, toolError } from '../platform/primitives';
import { gmailFor, signInRequired, withHints } from './shared/gmail';
import { ModifyThreadInputSchema, ModifyThreadOutputSchema } from './shared/schemas';

const ACTION_LABELS: Record<string, { add?: string[]; remove?: string[] }> = {
  archive: { remove: ['INBOX'] },
  unarchive: { add: ['INBOX'] },
  markRead: { remove: ['UNREAD'] },
  markUnread: { add: ['UNREAD'] },
  star: { add: ['STARRED'] },
  unstar: { remove: ['STARRED'] },
  trash: { add: ['TRASH'] },
  untrash: { remove: ['TRASH'] },
  spam: { add: ['SPAM'] },
  unspam: { remove: ['SPAM'] },
};

const CONFLICTS: Array<[string, string]> = [
  ['archive', 'unarchive'],
  ['markRead', 'markUnread'],
  ['star', 'unstar'],
  ['trash', 'untrash'],
  ['spam', 'unspam'],
];

export const modifyThread = defineTool(
  'modify_thread',
  {
    title: 'Modify Threads',
    description:
      'Batch add/remove labels on threads (up to 100). Actions: archive, star, markRead, trash, or raw label IDs.',
    inputSchema: ModifyThreadInputSchema,
    outputSchema: ModifyThreadOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();

    const { addLabelIds, removeLabelIds, error } = labelChanges(args);
    if (error) {
      return toolError(
        withHints(error, [
          'Use actions for common tasks (archive, markRead, star) or provide addLabelIds/removeLabelIds.',
          'Call list_labels to discover custom label ids.',
        ]),
      );
    }

    const results = await Promise.all(
      args.threadIds.map(async (threadId) => {
        try {
          await gmail.modifyThread({ threadId, addLabelIds, removeLabelIds });
          return { threadId, success: true };
        } catch (failure) {
          return { threadId, success: false, error: (failure as Error).message };
        }
      }),
    );
    const succeeded = results.filter((result) => result.success).length;
    const failed = results.length - succeeded;
    const structured = ModifyThreadOutputSchema.parse({
      results,
      summary: { total: args.threadIds.length, succeeded, failed },
      applied: {
        addLabelIds: addLabelIds.length > 0 ? addLabelIds : undefined,
        removeLabelIds: removeLabelIds.length > 0 ? removeLabelIds : undefined,
      },
      meta: {
        nextSteps: failed > 0 ? ['Retry failed threads or check thread IDs.'] : undefined,
        relatedTools: ['search_threads', 'list_labels'],
      },
    });

    const added = addLabelIds.length ? `+${addLabelIds.join(',')}` : '';
    const removed = removeLabelIds.length ? `-${removeLabelIds.join(',')}` : '';
    const lines = [
      `Modified ${succeeded}/${args.threadIds.length} threads. ${[added, removed].filter(Boolean).join(' ')}`,
    ];
    for (const result of results) {
      if (!result.success) lines.push(`  - ${result.threadId}: ${result.error ?? 'Unknown error'}`);
    }
    return { content: [{ type: 'text', text: lines.join('\n') }], structuredContent: structured };
  },
);

function labelChanges(args: {
  addLabelIds?: string[] | undefined;
  removeLabelIds?: string[] | undefined;
  actions?: Record<string, boolean | undefined> | undefined;
}): { addLabelIds: string[]; removeLabelIds: string[]; error?: string } {
  const add = new Set(args.addLabelIds ?? []);
  const remove = new Set(args.removeLabelIds ?? []);
  const actions = args.actions ?? {};

  if (CONFLICTS.some(([one, other]) => actions[one] && actions[other])) {
    return {
      addLabelIds: [],
      removeLabelIds: [],
      error: 'Conflicting actions specified (e.g., archive and unarchive).',
    };
  }
  for (const [action, mapping] of Object.entries(ACTION_LABELS)) {
    if (!actions[action]) continue;
    for (const label of mapping.add ?? []) add.add(label);
    for (const label of mapping.remove ?? []) remove.add(label);
  }
  const overlap = [...add].filter((label) => remove.has(label));
  if (overlap.length > 0) {
    return {
      addLabelIds: [],
      removeLabelIds: [],
      error: `Conflicting label operations for: ${overlap.join(', ')}.`,
    };
  }
  const addLabelIds = [...add];
  const removeLabelIds = [...remove];
  if (addLabelIds.length === 0 && removeLabelIds.length === 0) {
    return { addLabelIds, removeLabelIds, error: 'No label changes provided.' };
  }
  return { addLabelIds, removeLabelIds };
}
