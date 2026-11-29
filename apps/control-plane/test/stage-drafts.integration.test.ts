import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../src/test-app.js';
import { ArtifactsService } from '../src/modules/artifacts/artifacts.service.js';
import { stageDraftProposalSchema } from '@titan/contracts';
import { EventsService } from '../src/modules/events/events.service.js';

let api: Awaited<ReturnType<typeof createTestApp>>;
const stages = ['questions', 'research', 'design', 'structure', 'plan'] as const;
const checksum = (value: unknown) => `sha256:${createHash('sha256').update(JSON.stringify(stageDraftProposalSchema.parse(value))).digest('hex')}`;
beforeEach(async () => { vi.stubEnv('TITAN_CONSOLE_TOKEN', 'stage-console'); api = await createTestApp(); });
afterEach(async () => { await api?.close(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const base = (taskId: string, projectId = 'project_dev') => `/api/projects/${projectId}/tasks/${taskId}/stage-drafts`;
const context = (taskId: string, projectId?: string) => api.get(`${base(taskId, projectId)}/context`).set('Authorization', 'Bearer stage-console');
const accept = (taskId: string, body: unknown, projectId?: string) => api.post(`${base(taskId, projectId)}/accept`).set('Authorization', 'Bearer stage-console').send(body);
async function artifact(taskId: string, type: string, sources: string[] = [], content = `# ${type} ${randomUUID()}`) {
  return (await api.post(`/api/tasks/${taskId}/artifacts`).set('Idempotency-Key', randomUUID()).send({ type, content, sourceArtifacts: sources }).expect(201)).body;
}
async function setup(stage = 'research') {
  const task = (await api.post('/api/projects/project_dev/tasks').set('Idempotency-Key', randomUUID()).send({ title: '阶段任务', goal: '可靠生成草稿', acceptanceCriteria: ['保留审批门禁'], priority: 'medium' }).expect(201)).body;
  let previous: string | undefined;
  for (const [index, type] of stages.entries()) {
    if (type === stage) break;
    const created = await artifact(task.id, type, previous ? [previous] : [], `${type}\n${'文'.repeat(3200)}`);
    await api.post(`/api/artifacts/${created.artifactId}/approve`).expect(200);
    await api.post(`/api/tasks/${task.id}/stage`).send({ stage: stages[index + 1], expectedVersion: index + 1 }).expect(200);
    previous = created.artifactId;
  }
  return task.id as string;
}
async function input(taskId: string) {
  const { sourceContents: _, taskTitle: _title, goal: _goal, acceptanceCriteria: _criteria, ...fields } = (await context(taskId).expect(200)).body;
  const proposal = { ...fields, title: '阶段草稿', content: `# 已确认草稿\n${randomUUID()}` };
  return { sourceTurnId: randomUUID(), proposalChecksum: checksum(proposal), confirmed: true, proposal };
}

describe('阶段草稿控制面', () => {
  it.each(['research', 'design', 'structure', 'plan'])('%s 读取全链限长正文并只保存待审草稿', async stage => {
    const id = await setup(stage);
    const ctx = (await context(id).expect(200)).body;
    expect(ctx.sourceArtifacts).toHaveLength(stages.indexOf(stage as typeof stages[number]));
    expect(ctx.sourceContents.map((item: { content: string }) => item.content.length)).toEqual(ctx.sourceArtifacts.map(() => 3000));
    expect(ctx.previousArtifactId).toBeNull();
    const body = await input(id);
    const saved = (await accept(id, body).expect(201)).body;
    expect(saved).toMatchObject({ sourceTurnId: body.sourceTurnId, proposalChecksum: body.proposalChecksum, taskId: id, artifact: { type: stage, status: 'draft', reviewState: 'pending', sourceArtifacts: ctx.sourceArtifacts.map((item: { artifactId: string }) => item.artifactId) } });
    expect((await context(id)).body.previousArtifactId).toBe(saved.artifact.artifactId);
    expect((await api.get(`/api/tasks/${id}`)).body).toMatchObject({ stage, version: ctx.taskVersion });
    expect(await api.db.selectFrom('run').selectAll().execute()).toEqual([]);
    expect(await api.db.selectFrom('session').selectAll().execute()).toEqual([]);
    const events = await api.db.selectFrom('event').selectAll().where('task_id', '=', id).execute();
    const accepted = events.filter(row => row.event_type === 'stage_draft.accepted');
    expect(accepted).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(body.proposal.content);
    const outbox = await api.db.selectFrom('outbox_event').selectAll().where('event_id', 'in', events.map(event => event.event_id)).execute();
    expect(JSON.stringify(outbox)).not.toContain(body.proposal.content);
    const audit = await api.db.selectFrom('audit_log').selectAll().where('action', '=', 'stage_draft.accepted').where('target_id', '=', id).execute();
    expect(audit).toHaveLength(1);
    expect(audit[0]?.trace_id).toBe(accepted[0]?.trace_id);
    expect(JSON.stringify(audit)).not.toContain(body.proposal.content);
  });
  it('认证、项目归属、严格输入和 checksum 校验', async () => {
    const id = await setup(); const body = await input(id);
    await api.get(`${base(id)}/context`).expect(401);
    await api.post(`${base(id)}/accept`).send(body).expect(401);
    await context(id, 'project_wrong').expect(404);
    await accept(id, body, 'project_wrong').expect(404);
    for (const invalid of [{ ...body, confirmed: false }, { ...body, extra: true }, { ...body, proposalChecksum: `sha256:${'0'.repeat(64)}` }, { ...body, proposal: { ...body.proposal, taskId: 'task_wrong' }, proposalChecksum: checksum({ ...body.proposal, taskId: 'task_wrong' }) }]) await accept(id, invalid).expect(400);
  });
  it('无批准上游与非 active 或非准备阶段拒绝读取', async () => {
    const id = await setup();
    const body = await input(id);
    const reads = vi.spyOn(ArtifactsService.prototype, 'content');
    await artifact(id, 'questions');
    await context(id).expect(400);
    expect(reads).not.toHaveBeenCalled();
    await accept(id, body).expect(409);
    await api.db.updateTable('task').set({ status: 'completed' }).where('id', '=', id).execute();
    await context(id).expect(400);
    await accept(id, body).expect(409);
    await api.db.updateTable('task').set({ status: 'active', stage: 'questions' }).where('id', '=', id).execute();
    await context(id).expect(400);
  });
  it('任务版本变化、阶段变化和上游新版均产生 VERSION_CONFLICT', async () => {
    for (const change of ['version', 'stage', 'upstream', 'unapproved']) {
      const id = await setup(); const body = await input(id);
      if (change === 'version') await api.db.updateTable('task').set({ version: body.proposal.taskVersion + 1 }).where('id', '=', id).execute();
      else if (change === 'stage') await api.db.updateTable('task').set({ stage: 'design' }).where('id', '=', id).execute();
      else {
        const replacement = await artifact(id, 'questions');
        if (change === 'upstream') await api.post(`/api/artifacts/${replacement.artifactId}/approve`).expect(200);
      }
      const response = await accept(id, body).expect(409);
      expect(response.body.code).toBe('VERSION_CONFLICT');
    }
  });
  it('同阶段新版本阻止过期确认，响应丢失后跨阶段重试仍返回原工件', async () => {
    const id = await setup(); const body = await input(id);
    const saved = (await accept(id, body).expect(201)).body;
    const stale = { ...body, sourceTurnId: randomUUID() };
    expect((await accept(id, stale).expect(409)).body.code).toBe('VERSION_CONFLICT');
    await api.post(`/api/artifacts/${saved.artifact.artifactId}/approve`).expect(200);
    await api.post(`/api/tasks/${id}/stage`).send({ stage: 'design', expectedVersion: body.proposal.taskVersion }).expect(200);
    expect((await accept(id, body).expect(201)).body).toEqual(saved);
    const changed = { ...body.proposal, title: '其他草稿' };
    await accept(id, { ...body, proposal: changed, proposalChecksum: checksum(changed) }).expect(409);
  });
  it('不同提案并发确认只能保存一个，同来源并发返回相同 ID', async () => {
    const id = await setup(); const body = await input(id);
    const responses = await Promise.all([accept(id, body), accept(id, { ...body, sourceTurnId: randomUUID() })]);
    expect(responses.map(row => row.status).sort()).toEqual([201, 409]);
    const next = await input(id);
    const retries = await Promise.all([accept(id, next), accept(id, next)]);
    expect(retries.map(row => row.status)).toEqual([201, 201]);
    expect(retries[0]!.body.artifact.artifactId).toBe(retries[1]!.body.artifact.artifactId);
  });
  it('精确验证来源顺序、checksum 与完整链，正文 checksum 变化拒绝上下文', async () => {
    const id = await setup('design'); const body = await input(id);
    for (const sources of [body.proposal.sourceArtifacts.slice().reverse(), body.proposal.sourceArtifacts.slice(0, 1), body.proposal.sourceArtifacts.map((source: { artifactId: string; checksum: string }) => ({ ...source, checksum: `sha256:${'0'.repeat(64)}` }))]) {
      const proposal = { ...body.proposal, sourceArtifacts: sources };
      expect((await accept(id, { ...body, proposal, proposalChecksum: checksum(proposal) }).expect(409)).body.code).toBe('VERSION_CONFLICT');
    }
    const content = vi.spyOn(ArtifactsService.prototype, 'content').mockResolvedValueOnce({ content: 'changed', checksum: `sha256:${'0'.repeat(64)}`, format: 'markdown', bytes: 7 });
    await context(id).expect(409);
    content.mockRestore();
  });
  it('拒绝跨任务来源和已批准但断裂的上游链，绝不读取这些正文', async () => {
    const id = await setup('design'); const body = await input(id);
    const other = await setup();
    const foreign = (await context(other)).body.sourceArtifacts[0];
    const proposal = { ...body.proposal, sourceArtifacts: [foreign, body.proposal.sourceArtifacts[1]] };
    await accept(id, { ...body, proposal, proposalChecksum: checksum(proposal) }).expect(409);
    const replacement = await artifact(id, 'research');
    await api.post(`/api/artifacts/${replacement.artifactId}/approve`).expect(200);
    const reads = vi.spyOn(ArtifactsService.prototype, 'content');
    expect((await context(id).expect(400)).body.code).toBe('APPROVAL_REQUIRED');
    expect(reads).not.toHaveBeenCalled();
    expect((await accept(id, body).expect(409)).body.code).toBe('VERSION_CONFLICT');
  });
  it('持久化失败回滚幂等、事件和工件，允许重试', async () => {
    const id = await setup(); const body = await input(id);
    const fail = vi.spyOn(ArtifactsService.prototype, 'createInTransaction').mockRejectedValueOnce(new Error('synthetic failure'));
    await accept(id, body).expect(500);
    expect(await api.db.selectFrom('idempotency_record').selectAll().where('scope_key', '=', `task:${id}:stage-draft`).execute()).toEqual([]);
    fail.mockRestore();
    await accept(id, body).expect(201);
  });
  it('接纳事件失败原子回滚已创建工件、事件、审计和幂等', async () => {
    const id = await setup(); const body = await input(id);
    const before = await api.db.selectFrom('event').selectAll().where('task_id', '=', id).execute();
    const append = EventsService.prototype.append;
    vi.spyOn(EventsService.prototype, 'append').mockImplementation(function (this: EventsService, trx, event) {
      if (event.eventType === 'stage_draft.accepted') throw new Error('synthetic event failure');
      return append.call(this, trx, event);
    });
    await accept(id, body).expect(500);
    expect(await api.db.selectFrom('artifact').selectAll().where('task_id', '=', id).where('type', '=', 'research').execute()).toEqual([]);
    expect(await api.db.selectFrom('event').selectAll().where('task_id', '=', id).execute()).toEqual(before);
    expect(await api.db.selectFrom('audit_log').selectAll().where('action', '=', 'stage_draft.accepted').execute()).toEqual([]);
    expect(await api.db.selectFrom('idempotency_record').selectAll().where('scope_key', '=', `task:${id}:stage-draft`).execute()).toEqual([]);
    vi.restoreAllMocks();
    await accept(id, body).expect(201);
  });
});
