import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { conversationProjectIdSchema, DomainError, stageDraftContextSchema, stageDraftPersistSchema, stageDraftSchema } from '@titan/contracts';
import type { StageDraftContext } from '@titan/contracts';
import type { Artifact } from '@titan/domain';
import type { Transaction } from 'kysely';
import { DatabaseService } from '../../database/database.service.js';
import type { Database } from '../../database/types.js';
import { IdempotencyService } from '../../common/idempotency.service.js';
import { ArtifactsService } from '../artifacts/artifacts.service.js';
import { EventsService } from '../events/events.service.js';
import { qrspiArtifactStages, requireApprovedStageChain } from '../tasks/qrspi-gate.js';

type AcceptedDraft = { sourceTurnId: string; proposalChecksum: string; taskId: string; artifact: Artifact };

@Injectable()
export class StageDraftsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ArtifactsService) private readonly artifacts: ArtifactsService,
    @Inject(EventsService) private readonly events: EventsService,
  ) {}

  async context(projectId: string, taskId: string): Promise<StageDraftContext> {
    conversationProjectIdSchema.parse(projectId);
    return this.database.db.transaction().execute(async trx => {
      const task = await this.lockTask(trx, projectId, taskId);
      const stage = stageDraftSchema.safeParse(task.stage);
      if (task.status !== 'active' || !stage.success) throw new DomainError('INVALID_STATE_TRANSITION', 'stage drafts require an active preparation task');
      const chain = await this.upstream(trx, taskId, stage.data);
      const sourceArtifacts = chain.map(({ artifactId, checksum }) => ({ artifactId, checksum }));
      const sourceContents = [];
      // task 锁覆盖创建、审批和阶段推进；正文复用安全读取并核对锁内选中的校验和。
      for (const source of sourceArtifacts) {
        const content = await this.artifacts.content(source.artifactId, trx);
        if (content.checksum !== source.checksum) throw new DomainError('VERSION_CONFLICT', 'upstream content changed');
        sourceContents.push({ artifactId: source.artifactId, content: content.content.slice(0, 3000) });
      }
      return stageDraftContextSchema.parse({
        taskId, taskVersion: task.version, stage: stage.data, taskTitle: task.title,
        goal: task.goal, acceptanceCriteria: task.acceptance_criteria,
        sourceArtifacts, sourceContents, previousArtifactId: await this.latest(trx, taskId, stage.data),
      });
    });
  }

  async accept(projectId: string, taskId: string, input: unknown): Promise<AcceptedDraft> {
    conversationProjectIdSchema.parse(projectId);
    const parsed = stageDraftPersistSchema.parse(input);
    const { proposal, sourceTurnId, proposalChecksum } = parsed;
    const checksum = `sha256:${createHash('sha256').update(JSON.stringify(proposal)).digest('hex')}`;
    if (checksum !== proposalChecksum) throw new DomainError('VALIDATION_FAILED', 'proposal checksum mismatch');
    if (proposal.taskId !== taskId) throw new DomainError('VALIDATION_FAILED', 'proposal task does not match request');
    return this.database.db.transaction().execute(async trx => {
      const task = await this.lockTask(trx, projectId, taskId);
      const scope = `task:${taskId}:stage-draft`;
      const existing = await this.idempotency.read<AcceptedDraft>(trx, scope, sourceTurnId, parsed);
      if (existing) return existing;
      if (task.status !== 'active' || task.version !== proposal.taskVersion || task.stage !== proposal.stage) {
        throw new DomainError('VERSION_CONFLICT', 'task changed since draft generation');
      }
      let chain;
      try { chain = await this.upstream(trx, taskId, proposal.stage); }
      catch (error) {
        if (error instanceof DomainError && error.code === 'APPROVAL_REQUIRED') throw new DomainError('VERSION_CONFLICT', 'approved upstream chain changed');
        throw error;
      }
      const sources = chain.map(({ artifactId, checksum }) => ({ artifactId, checksum }));
      if (JSON.stringify(sources) !== JSON.stringify(proposal.sourceArtifacts)
        || await this.latest(trx, taskId, proposal.stage) !== proposal.previousArtifactId) {
        throw new DomainError('VERSION_CONFLICT', 'draft artifact context changed');
      }
      const artifact = await this.artifacts.createInTransaction(trx, taskId, {
        type: proposal.stage, content: proposal.content, sourceArtifacts: sources.map(source => source.artifactId),
      }, `stage-draft:${sourceTurnId}`);
      const result = { sourceTurnId, proposalChecksum, taskId, artifact };
      const payload = { sourceTurnId, proposalChecksum, taskId, artifactId: artifact.artifactId, stage: proposal.stage };
      const event = await this.events.append(trx, {
        eventType: 'stage_draft.accepted', projectId, taskId, actor: { type: 'user', id: 'local-user' }, payload,
      });
      await trx.insertInto('audit_log').values({
        id: `audit_${randomUUID()}`, actor_type: 'user', actor_id: 'local-user',
        action: 'stage_draft.accepted', target_type: 'task', target_id: taskId, trace_id: event.traceId,
        payload: { ...payload, projectId },
      }).execute();
      await this.idempotency.write(trx, scope, sourceTurnId, parsed, result as unknown as Record<string, unknown>, 201);
      return result;
    });
  }

  private async lockTask(trx: Transaction<Database>, projectId: string, taskId: string) {
    const task = await trx.selectFrom('task').selectAll().where('id', '=', taskId).where('project_id', '=', projectId).forUpdate().executeTakeFirst();
    if (!task) throw new DomainError('RESOURCE_NOT_FOUND', 'task was not found in project');
    return task;
  }

  private upstream(trx: Transaction<Database>, taskId: string, stage: StageDraftContext['stage']) {
    const index = qrspiArtifactStages.indexOf(stage);
    return requireApprovedStageChain(trx, taskId, qrspiArtifactStages[index - 1]!);
  }

  private async latest(trx: Transaction<Database>, taskId: string, stage: StageDraftContext['stage']) {
    const latest = await trx.selectFrom('artifact').select('artifact_id').where('task_id', '=', taskId).where('type', '=', stage)
      .orderBy('version', 'desc').executeTakeFirst();
    return latest?.artifact_id ?? null;
  }
}
