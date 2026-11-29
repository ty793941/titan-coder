import { createHash } from 'node:crypto';
import { stageDraftAcceptSchema, stageDraftContextSchema, stageDraftProposalSchema } from '../../../packages/contracts/dist/index.js';

async function controlRequest({ controlPlaneUrl, consoleToken }, path, body) {
  let response;
  try {
    response = await fetch(`${controlPlaneUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${consoleToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
  } catch { throw new Error('CONTROL_PLANE_UNAVAILABLE'); }
  if (response.status === 404) throw new Error('NOT_FOUND');
  if ([400, 409, 403].includes(response.status)) throw new Error('CONVERSATION_PROPOSAL_CONFLICT');
  if (!response.ok) throw new Error('CONTROL_PLANE_UNAVAILABLE');
  return response.json();
}

export async function stageDraftContext(options, projectId, input) {
  if (!input.taskId || !input.taskVersion || !input.stage) throw new Error('INVALID_REQUEST');
  const context = stageDraftContextSchema.parse(await controlRequest(options, `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(input.taskId)}/stage-drafts/context`));
  if (context.taskId !== input.taskId || context.taskVersion !== input.taskVersion || context.stage !== input.stage) throw new Error('CONVERSATION_PROPOSAL_CONFLICT');
  return context;
}

export async function acceptStageDraft(options) {
  const { projectId, taskId, conversations } = options;
  const input = stageDraftAcceptSchema.parse(options.input);
  if (input.taskId !== taskId) throw new Error('CONVERSATION_PROPOSAL_CONFLICT');
  const snapshot = await conversations.request('read', projectId);
  const turn = snapshot.projectId === projectId && snapshot.turns.find(turn => turn.id === input.turnId);
  if (!turn || turn.mode !== 'stage-draft' || turn.status !== 'completed' || !turn.stageDraft) throw new Error('CONVERSATION_PROPOSAL_CONFLICT');
  const proposal = stageDraftProposalSchema.parse(turn.stageDraft);
  const checksum = `sha256:${createHash('sha256').update(JSON.stringify(proposal)).digest('hex')}`;
  if (checksum !== input.proposalChecksum || turn.stageDraftChecksum !== checksum || proposal.taskId !== taskId || proposal.taskVersion !== input.taskVersion) throw new Error('CONVERSATION_PROPOSAL_CONFLICT');
  return controlRequest(options, `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/stage-drafts/accept`, { sourceTurnId: turn.id, proposalChecksum: checksum, proposal, confirmed: true });
}
