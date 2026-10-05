import * as z from 'zod/v4';
import { defineTool } from '../platform/primitives';
import type { GmailClient } from '../services/gmail';
import { extractDisplayName, extractEmail, pickHeader, truncate } from '../services/gmail-messages';
import { gmailFailure, gmailFor, signInRequired } from './shared/gmail';

const ThreadPreviewSchema = z.object({
  threadId: z.string().describe('Thread ID for replies/actions.'),
  subject: z.string().optional(),
  from: z.string().optional().describe('Sender display name.'),
  email: z.string().optional().describe('Sender email address for replies.'),
});

const InboxOverviewOutputSchema = z
  .object({
    account: z.string().email().describe('Connected Gmail account.'),
    period: z.string().describe('Time period covered (e.g., "last 7 days").'),
    counts: z
      .object({
        total: z.number().describe('All threads in the period.'),
        unread: z.number().describe('Unread threads in the period.'),
        inbox: z.number().describe('Inbox threads in the period.'),
        sent: z.number().describe('Sent threads in the period.'),
        starred: z.number().describe('Starred threads in the period.'),
        important: z.number().optional().describe('Important threads in the period.'),
      })
      .strict(),
    highlights: z
      .object({
        recentUnread: z
          .array(ThreadPreviewSchema)
          .optional()
          .describe('Most recent unread threads.'),
        starred: z.array(ThreadPreviewSchema).optional().describe('Starred threads in period.'),
      })
      .optional(),
    meta: z
      .object({
        nextSteps: z.array(z.string()).optional(),
      })
      .optional(),
  })
  .strict();

type ThreadPreview = z.infer<typeof ThreadPreviewSchema>;

export const inboxOverview = defineTool(
  'inbox_overview',
  {
    title: 'Inbox Overview',
    description:
      'Get inbox stats + highlights for a time range (default: 7 days). Returns counts (unread, inbox, sent, starred, important) plus previews of recent unread and starred threads.',
    inputSchema: z
      .object({
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe('Number of days to look back. Default: 7.'),
      })
      .strict(),
    outputSchema: InboxOverviewOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  async (args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    const days = args.days ?? 7;
    const baseQuery = `newer_than:${days}d`;
    const period = `last ${days} day${days === 1 ? '' : 's'}`;

    try {
      const count = (q: string, labelIds?: string[]) =>
        gmail.listThreads({ q, ...(labelIds && { labelIds }), maxResults: 1 });
      const [profile, total, unread, inbox, sent, starred, important, unreadList, starredList] =
        await Promise.all([
          gmail.getProfile(),
          count(baseQuery),
          count(`${baseQuery} is:unread`),
          count(baseQuery, ['INBOX']),
          count(`${baseQuery} from:me`),
          count(`${baseQuery} is:starred`),
          count(`${baseQuery} is:important`),
          gmail.listThreads({ q: `${baseQuery} is:unread`, maxResults: 5 }),
          gmail.listThreads({ q: `${baseQuery} is:starred`, maxResults: 5 }),
        ]);

      const counts = {
        total: total.resultSizeEstimate ?? 0,
        unread: unread.resultSizeEstimate ?? 0,
        inbox: inbox.resultSizeEstimate ?? 0,
        sent: sent.resultSizeEstimate ?? 0,
        starred: starred.resultSizeEstimate ?? 0,
        important: (important.resultSizeEstimate ?? 0) || undefined,
      };
      const [recentUnread, starredPreviews] = await Promise.all([
        previews(
          gmail,
          (unreadList.threads ?? []).map((thread) => thread.id),
        ),
        previews(
          gmail,
          (starredList.threads ?? []).map((thread) => thread.id),
        ),
      ]);
      const highlights =
        recentUnread.length > 0 || starredPreviews.length > 0
          ? {
              recentUnread: recentUnread.length > 0 ? recentUnread : undefined,
              starred: starredPreviews.length > 0 ? starredPreviews : undefined,
            }
          : undefined;
      const nextSteps = [
        recentUnread.length > 0
          ? 'To reply: use threadId and email from highlights with create_draft.'
          : null,
        counts.unread > 0
          ? `search_threads query="${baseQuery} is:unread" to see all unread.`
          : null,
        counts.starred > 0 ? 'modify_thread to batch archive/star threads.' : null,
      ].filter((step): step is string => step !== null);

      const structured = InboxOverviewOutputSchema.parse({
        account: profile.emailAddress,
        period,
        counts,
        highlights,
        meta: nextSteps.length > 0 ? { nextSteps } : undefined,
      });

      const lines = [
        `${profile.emailAddress} (${period}): ${counts.unread} unread, ${counts.inbox} inbox, ${counts.sent} sent, ${counts.starred} starred`,
      ];
      for (const [heading, list] of [
        ['Recent unread:', recentUnread],
        ['Starred:', starredPreviews],
      ] as const) {
        if (list.length === 0) continue;
        lines.push('', heading);
        for (const thread of list) {
          const from = truncate(thread.from ?? '?', 25);
          const subject = thread.subject ? truncate(thread.subject, 40) : '(no subject)';
          const email = thread.email ? ` <${thread.email}>` : '';
          lines.push(`  ${from}${email}: ${subject} [${thread.threadId}]`);
        }
      }
      return { content: [{ type: 'text', text: lines.join('\n') }], structuredContent: structured };
    } catch (error) {
      return gmailFailure('get inbox overview', error);
    }
  },
);

/** Subject and sender of the first message of up to five threads. */
async function previews(gmail: GmailClient, threadIds: string[]): Promise<ThreadPreview[]> {
  const threads = await Promise.all(
    threadIds
      .slice(0, 5)
      .map((id) =>
        gmail.getThread({ id, format: 'metadata', metadataHeaders: ['Subject', 'From'] }),
      ),
  );
  return threads.map((thread) => {
    const headers = thread.messages?.[0]?.payload?.headers;
    const fromHeader = pickHeader(headers, 'From');
    return {
      threadId: thread.id,
      subject: pickHeader(headers, 'Subject'),
      from: extractDisplayName(fromHeader),
      email: extractEmail(fromHeader),
    };
  });
}
