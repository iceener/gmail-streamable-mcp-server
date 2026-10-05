import * as z from 'zod/v4';
import { defineTool } from '../platform/primitives';
import { gmailFailure, gmailFor, signInRequired } from './shared/gmail';

const GetProfileOutputSchema = z
  .object({
    email: z.string().email().describe('The connected Gmail account email.'),
  })
  .strict();

export const getProfile = defineTool(
  'get_profile',
  {
    title: 'Get Profile',
    description:
      'Get the connected Gmail account email. Returns only the email address for identity confirmation.',
    inputSchema: z.object({}).strict(),
    outputSchema: GetProfileOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  },
  async (_args, ctx, deps) => {
    const gmail = gmailFor(ctx, deps);
    if (!gmail) return signInRequired();
    try {
      const profile = await gmail.getProfile();
      return {
        content: [{ type: 'text', text: `Connected as ${profile.emailAddress}` }],
        structuredContent: GetProfileOutputSchema.parse({ email: profile.emailAddress }),
      };
    } catch (error) {
      return gmailFailure('get profile', error);
    }
  },
);
