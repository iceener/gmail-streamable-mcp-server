import {
  type ComposeMessageInput,
  encodeMimeMessage,
  normalizeAddressList,
} from '../../services/gmail-messages';

export interface ComposeArgs {
  from?: string | undefined;
  to?: string | string[] | undefined;
  cc?: string | string[] | undefined;
  bcc?: string | string[] | undefined;
  replyTo?: string | string[] | undefined;
  subject?: string | undefined;
  text?: string | undefined;
  html?: string | undefined;
  inReplyTo?: string | undefined;
  references?: string[] | undefined;
  raw?: string | undefined;
}

/** The `raw` message for a draft: the given raw message, or one built from the fields. */
export function composeRaw(args: ComposeArgs): { raw?: string; error?: string } {
  if (args.raw && args.raw.trim().length > 0) return { raw: args.raw.trim() };

  const input: ComposeMessageInput = {
    from: args.from,
    to: normalizeAddressList(args.to),
    cc: normalizeAddressList(args.cc),
    bcc: normalizeAddressList(args.bcc),
    replyTo: normalizeAddressList(args.replyTo),
    subject: args.subject,
    text: args.text,
    html: args.html,
    inReplyTo: args.inReplyTo,
    references: args.references,
  };
  if ((input.to?.length ?? 0) + (input.cc?.length ?? 0) + (input.bcc?.length ?? 0) === 0) {
    return { error: 'At least one recipient is required (to, cc, or bcc).' };
  }
  return { raw: encodeMimeMessage(input) };
}

/** Like `composeRaw`, but no fields at all means "keep the draft as it is". */
export function composeRawIfProvided(args: ComposeArgs): { raw?: string; error?: string } {
  if (args.raw && args.raw.trim().length > 0) return { raw: args.raw.trim() };
  const hasFields =
    args.from ||
    args.to ||
    args.cc ||
    args.bcc ||
    args.replyTo ||
    args.subject ||
    args.text ||
    args.html ||
    args.inReplyTo ||
    (args.references && args.references.length > 0);
  return hasFields ? composeRaw(args) : {};
}
