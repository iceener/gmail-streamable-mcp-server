import { createDraft } from './create-draft';
import { getMessage } from './get-message';
import { getProfile } from './get-profile';
import { getThread } from './get-thread';
import { inboxOverview } from './inbox-overview';
import { listLabels } from './list-labels';
import { modifyThread } from './modify-thread';
import { searchThreads } from './search-threads';
import { sendDraft } from './send-draft';
import { updateDraft } from './update-draft';

/** Every tool, in the order clients list them. The order is part of the published contract. */
export const tools = [
  getProfile,
  inboxOverview,
  listLabels,
  modifyThread,
  searchThreads,
  getThread,
  getMessage,
  createDraft,
  updateDraft,
  sendDraft,
];
