import { type OAuthProvider, readStandardTokenResponse } from '../oauth/provider';

/** What the server may do in the user's mailbox. Users grant all three at sign-in. */
export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly', // read threads, messages and labels
  'https://www.googleapis.com/auth/gmail.compose', // create, update and send drafts
  'https://www.googleapis.com/auth/gmail.modify', // change labels: archive, star, read state
] as const;

/**
 * Google as the proxy's provider. The client ID and secret are the server's own Google OAuth
 * client (secrets `PROVIDER_CLIENT_ID` and `PROVIDER_CLIENT_SECRET`), whose authorized
 * redirect URI is `<server origin>/oauth/callback`.
 */
export const googleOAuth: OAuthProvider = {
  name: 'Google',
  authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  scopes: GMAIL_SCOPES,
  // Without offline access Google issues no refresh token. Without consent it issues one only
  // the first time a user signs in, and a second sign-in would leave the server without one.
  authorizationParams: { access_type: 'offline', prompt: 'consent' },
  // Google answers RFC 6749 token responses. A refresh response omits `refresh_token`, and
  // the proxy keeps the one it has.
  readTokens: readStandardTokenResponse,
};
