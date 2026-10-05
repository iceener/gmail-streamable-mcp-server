import * as z from 'zod/v4';

/**
 * Input and output schemas shared by the Gmail tools. They are the published tool contract:
 * `tests/contract.test.ts` compares the JSON Schemas clients receive with the recorded ones,
 * so change them only on purpose.
 */

export const MessageFormatSchema = z
  .enum(['minimal', 'metadata', 'full', 'raw'])
  .describe(
    'Message format: minimal (ids + snippet), metadata (headers only), full (headers + body), raw (RFC 2822 base64url).',
  );

const AddressSchema = z.string().min(1).describe('Email address. Example: "alice@example.com".');

const AddressListSchema = z
  .union([AddressSchema, z.array(AddressSchema).min(1)])
  .describe('Single address or array of addresses.');

export const SearchThreadsInputSchema = z.strictObject({
  query: z
    .string()
    .optional()
    .describe(
      'Gmail search query. Omit for newest threads (no filtering). Examples: "from:alice", "is:unread", "newer_than:7d".',
    ),
  labelIds: z
    .array(z.string())
    .optional()
    .describe('Filter threads by label IDs (from list_labels).'),
  includeSpamTrash: z
    .boolean()
    .optional()
    .describe('Include SPAM and TRASH in results. Default: false.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Max results (1-50). Default: 25. Use limit=1 with no query for single latest email.',
    ),
  cursor: z
    .string()
    .optional()
    .describe('Pagination cursor from previous response (nextPageToken).'),
});

export const GetThreadInputSchema = z.strictObject({
  threadId: z.string().min(1).describe('Thread ID to fetch.'),
  format: MessageFormatSchema.optional(),
  metadataHeaders: z
    .array(z.string())
    .optional()
    .describe('Specific headers to return (metadata format only).'),
  maxBodyChars: z
    .number()
    .int()
    .min(100)
    .max(200000)
    .optional()
    .describe('Max characters to return for message bodies. Default: 20000.'),
});

export const GetMessageInputSchema = z.strictObject({
  messageId: z.string().min(1).describe('Message ID to fetch.'),
  format: MessageFormatSchema.optional(),
  metadataHeaders: z
    .array(z.string())
    .optional()
    .describe('Specific headers to return (metadata format only).'),
  maxBodyChars: z
    .number()
    .int()
    .min(100)
    .max(200000)
    .optional()
    .describe('Max characters to return for the message body. Default: 20000.'),
});

export const ListLabelsInputSchema = z.strictObject({});

const ThreadActionsSchema = z
  .object({
    archive: z.boolean().optional().describe('Remove INBOX label (archive).'),
    unarchive: z.boolean().optional().describe('Add INBOX label (move to inbox).'),
    markRead: z.boolean().optional().describe('Remove UNREAD label.'),
    markUnread: z.boolean().optional().describe('Add UNREAD label.'),
    star: z.boolean().optional().describe('Add STARRED label.'),
    unstar: z.boolean().optional().describe('Remove STARRED label.'),
    trash: z.boolean().optional().describe('Add TRASH label.'),
    untrash: z.boolean().optional().describe('Remove TRASH label.'),
    spam: z.boolean().optional().describe('Add SPAM label.'),
    unspam: z.boolean().optional().describe('Remove SPAM label.'),
  })
  .strict();

export const ModifyThreadInputSchema = z.strictObject({
  threadIds: z
    .array(z.string().min(1))
    .min(1)
    .max(100)
    .describe('Thread IDs to modify (batch supported, max 100).'),
  addLabelIds: z.array(z.string()).optional().describe('Label IDs to add.'),
  removeLabelIds: z.array(z.string()).optional().describe('Label IDs to remove.'),
  actions: ThreadActionsSchema.optional().describe('Convenience actions for common labels.'),
});

export const ComposeFieldsSchema = z
  .object({
    from: AddressSchema.optional().describe('From address (optional).'),
    to: AddressListSchema.optional().describe('Primary recipients.'),
    cc: AddressListSchema.optional().describe('Cc recipients.'),
    bcc: AddressListSchema.optional().describe('Bcc recipients.'),
    replyTo: AddressListSchema.optional().describe('Reply-To address(es).'),
    subject: z.string().optional().describe('Email subject line.'),
    text: z.string().optional().describe('Plain text body.'),
    html: z.string().optional().describe('HTML body.'),
    inReplyTo: z.string().optional().describe('Message-ID of the email being replied to.'),
    references: z.array(z.string()).optional().describe('List of Message-IDs for thread context.'),
    threadId: z.string().optional().describe('Gmail thread ID to attach the message to.'),
    raw: z.string().optional().describe('Raw RFC 2822 message encoded as base64url.'),
  })
  .strict();

export const CreateDraftInputSchema = ComposeFieldsSchema.refine(
  (data) => {
    // Must have raw OR at least one recipient
    if (data.raw) return true;
    const hasRecipient = !!(data.to || data.cc || data.bcc);
    return hasRecipient;
  },
  { message: 'Provide raw RFC 2822 or at least one recipient (to, cc, or bcc).' },
);

export const UpdateDraftInputSchema = ComposeFieldsSchema.extend({
  draftId: z.string().min(1).describe('Draft ID to update.'),
}).strict();

export const SendDraftInputSchema = ComposeFieldsSchema.extend({
  draftId: z.string().min(1).describe('Draft ID to send.'),
}).strict();

export const MetaSchema = z
  .object({
    nextSteps: z
      .array(z.string())
      .optional()
      .describe('Actionable follow-ups based on the current result.'),
    hints: z
      .array(z.string())
      .optional()
      .describe('Helpful tips to refine queries or recover from errors.'),
    relatedTools: z
      .array(z.string())
      .optional()
      .describe('Tool names that commonly follow this call.'),
  })
  .strict();

export const PaginationSchema = z
  .object({
    hasMore: z.boolean().describe('True when another page is available.'),
    nextCursor: z.string().optional().describe('Pass to cursor for the next page.'),
    itemsReturned: z.number().describe('Number of items returned in this page.'),
    limit: z.number().describe('Max items requested per page.'),
  })
  .strict();

const LabelItemSchema = z
  .object({
    id: z.string().describe('Label id used in search filters.'),
    name: z.string().describe('Human-readable label name.'),
    type: z.string().optional().describe('Label type (system or user).'),
    messageListVisibility: z.string().optional(),
    labelListVisibility: z.string().optional(),
    messagesTotal: z.number().optional().describe('Total messages with this label.'),
    messagesUnread: z.number().optional().describe('Unread messages with this label.'),
    threadsTotal: z.number().optional().describe('Total threads with this label.'),
    threadsUnread: z.number().optional().describe('Unread threads with this label.'),
    color: z
      .object({
        textColor: z.string().optional(),
        backgroundColor: z.string().optional(),
      })
      .optional(),
  })
  .strict();

export const ListLabelsOutputSchema = z
  .object({
    items: z.array(LabelItemSchema),
    meta: MetaSchema.optional(),
  })
  .strict();

export const MessageHeaderSchema = z
  .object({
    subject: z.string().optional().describe('Email subject line.'),
    from: z.string().optional().describe('From header.'),
    to: z.string().optional().describe('To header.'),
    cc: z.string().optional().describe('Cc header.'),
    bcc: z.string().optional().describe('Bcc header.'),
    replyTo: z.string().optional().describe('Reply-To header.'),
    date: z.string().optional().describe('Date header.'),
    messageId: z.string().optional().describe('Message-Id header value.'),
    inReplyTo: z.string().optional().describe('In-Reply-To header value.'),
    references: z.string().optional().describe('References header value.'),
  })
  .strict();

export const MessageBodySchema = z
  .object({
    text: z.string().optional().describe('Plain text body if requested.'),
    html: z.string().optional().describe('HTML body if requested.'),
    raw: z.string().optional().describe('Raw RFC 2822 message if requested.'),
  })
  .strict();

export const MessageItemSchema = z
  .object({
    id: z.string().describe('Gmail message id.'),
    threadId: z.string().optional().describe('Gmail thread id.'),
    historyId: z.string().optional(),
    labelIds: z.array(z.string()).optional(),
    snippet: z.string().optional().describe('Short preview snippet.'),
    internalDate: z.string().optional(),
    sizeEstimate: z.number().optional(),
    webUrl: z.string().url().optional().describe('Gmail web link for this message/thread.'),
    headers: MessageHeaderSchema.optional(),
    rawHeaders: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
    body: MessageBodySchema.optional(),
  })
  .strict();

export const ThreadListItemSchema = z
  .object({
    id: z.string().describe('Gmail thread id (use as threadId for replies).'),
    subject: z.string().optional().describe('Email subject line.'),
    from: z.string().optional().describe('Sender display name.'),
    email: z.string().optional().describe('Sender email address (use for replies).'),
    date: z.string().optional().describe('Date of the most recent message.'),
    internalDate: z
      .string()
      .optional()
      .describe('Gmail internal date (ms since epoch) of the most recent message.'),
    snippet: z.string().optional().describe('Short preview snippet.'),
    messageCount: z.number().optional().describe('Number of messages in thread.'),
    isUnread: z.boolean().optional().describe('Whether the thread has unread messages.'),
    labelIds: z
      .array(z.string())
      .optional()
      .describe('Union of label ids across messages in the thread.'),
    labelNames: z.array(z.string()).optional().describe('Resolved label names for labelIds.'),
    webUrl: z.string().url().optional().describe('Gmail web link for this thread.'),
  })
  .strict();

export const SearchThreadsQuerySchema = z
  .object({
    query: z.string().optional().describe('Gmail search query string.'),
    labelIds: z.array(z.string()).optional().describe('Label ids used as filters.'),
    includeSpamTrash: z.boolean().optional().describe('Whether spam/trash are included.'),
    limit: z.number().optional().describe('Max results per page.'),
  })
  .strict();

export const SearchThreadsOutputSchema = z
  .object({
    query: SearchThreadsQuerySchema.optional(),
    items: z.array(ThreadListItemSchema),
    pagination: PaginationSchema.optional(),
    meta: MetaSchema.optional(),
  })
  .strict();

export const ThreadDetailSchema = z
  .object({
    id: z.string().describe('Gmail thread id.'),
    historyId: z.string().optional(),
    messageCount: z.number().describe('Number of messages in this thread.'),
    labelIds: z.array(z.string()).optional(),
    webUrl: z.string().url().optional().describe('Gmail web link for this thread.'),
    messages: z.array(MessageItemSchema),
  })
  .strict();

export const GetThreadOutputSchema = z
  .object({
    thread: ThreadDetailSchema,
    meta: MetaSchema.optional(),
  })
  .strict();

export const GetMessageOutputSchema = z
  .object({
    message: MessageItemSchema,
    meta: MetaSchema.optional(),
  })
  .strict();

export const ModifyThreadResultSchema = z
  .object({
    threadId: z.string().describe('Gmail thread id.'),
    success: z.boolean().describe('Whether the modification succeeded.'),
    error: z.string().optional().describe('Error message if failed.'),
  })
  .strict();

export const ModifyThreadOutputSchema = z
  .object({
    results: z.array(ModifyThreadResultSchema).describe('Results for each thread.'),
    summary: z
      .object({
        total: z.number().describe('Total threads processed.'),
        succeeded: z.number().describe('Threads successfully modified.'),
        failed: z.number().describe('Threads that failed.'),
      })
      .strict(),
    applied: z
      .object({
        addLabelIds: z.array(z.string()).optional(),
        removeLabelIds: z.array(z.string()).optional(),
      })
      .strict(),
    meta: MetaSchema.optional(),
  })
  .strict();

export const DraftItemSchema = z
  .object({
    id: z.string().describe('Gmail draft id.'),
    messageId: z.string().optional().describe('Underlying message id.'),
    threadId: z.string().optional().describe('Thread id if attached to a thread.'),
    snippet: z.string().optional().describe('Short preview snippet.'),
    labelIds: z.array(z.string()).optional(),
  })
  .strict();

export const CreateDraftOutputSchema = z
  .object({
    draft: DraftItemSchema,
    meta: MetaSchema.optional(),
  })
  .strict();

export const UpdateDraftOutputSchema = CreateDraftOutputSchema;

export const SendDraftOutputSchema = z
  .object({
    sent: MessageItemSchema,
    meta: MetaSchema.optional(),
  })
  .strict();

export type ThreadListItem = z.infer<typeof ThreadListItemSchema>;
