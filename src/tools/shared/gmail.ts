import type { ServerContext } from '@modelcontextprotocol/server';
import { providerToken } from '../../oauth/verifier';
import { type ToolErrorResult, toolError } from '../../platform/primitives';
import type { Deps } from '../../server';
import type { GmailClient } from '../../services/gmail';
import { getGmailErrorHints } from '../../services/gmail-messages';

/**
 * A Gmail client acting as the signed-in user, with the Google access token the OAuth proxy
 * resolved for this request. `undefined` without one, for example when authentication is off.
 */
export function gmailFor(ctx: ServerContext, deps: Deps): GmailClient | undefined {
  const token = providerToken(ctx.http?.authInfo);
  return token ? deps.gmail(token, ctx.mcpReq.signal) : undefined;
}

export function signInRequired(): ToolErrorResult {
  return toolError('Authentication required. Please sign in to Gmail.');
}

/** A failed Gmail call, told to the model with what to try next. */
export function gmailFailure(action: string, error: unknown): ToolErrorResult {
  const message = `Failed to ${action}: ${(error as Error).message}`;
  return toolError(withHints(message, getGmailErrorHints(message)));
}

export function withHints(message: string, hints?: string[]): string {
  if (!hints || hints.length === 0) return message;
  return `${message}\nHints: ${hints.join(' ')}`;
}

/** A one-paragraph summary of a list result, for the text the model reads. */
export function summarizeList(params: {
  subject: string;
  count: number;
  limit?: number;
  nextCursor?: string | undefined;
  previewLines?: string[];
  zeroReasonHints?: string[];
  nextSteps?: string[];
}): string {
  const bits: string[] = [];
  bits.push(
    `${params.subject}: ${params.count}${
      typeof params.limit === 'number' ? ` (limit ${params.limit})` : ''
    }${params.nextCursor ? ', more available' : ''}.`,
  );
  if (params.previewLines?.length) {
    bits.push(`Preview:\n${params.previewLines.map((line) => `- ${line}`).join('\n')}`);
  }
  if (!params.count && params.zeroReasonHints?.length) {
    bits.push(`No results. Try: ${params.zeroReasonHints.join('; ')}.`);
  }
  const next = params.nextSteps?.length
    ? `Suggested next steps: ${params.nextSteps.join(' ')}`
    : params.nextCursor
      ? `Suggested next steps: pass cursor '${params.nextCursor}' to fetch the next page.`
      : undefined;
  if (next) bits.push(next);
  return bits.join(' ');
}
