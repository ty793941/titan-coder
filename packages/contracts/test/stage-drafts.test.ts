import { describe, expect, it } from 'vitest';
import { stageDraftAcceptSchema, stageDraftProposalSchema } from '../src/index.js';

const proposal = {
  taskId: 'task_1',
  taskVersion: 4,
  stage: 'research' as const,
  title: '退款进度研究',
  content: '# 研究\n\n待验证问题：退款状态来源。',
  sourceArtifacts: [{ artifactId: 'artifact_1', checksum: `sha256:${'a'.repeat(64)}` }],
  previousArtifactId: null,
};

describe('阶段草稿契约', () => {
  it('接受受限阶段和完整来源', () => {
    expect(stageDraftProposalSchema.parse(proposal).stage).toBe('research');
  });

  it('拒绝执行阶段、URL 和无来源确认', () => {
    expect(stageDraftProposalSchema.safeParse({ ...proposal, stage: 'implement' }).success).toBe(false);
    expect(stageDraftProposalSchema.safeParse({ ...proposal, content: 'https://private' }).success).toBe(false);
    expect(stageDraftAcceptSchema.safeParse({ taskId: 'task_1', confirmed: true }).success).toBe(false);
  });
});
