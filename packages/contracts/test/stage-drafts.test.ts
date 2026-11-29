import { describe, expect, it } from 'vitest';
import { conversationRequestSchema, stageDraftAcceptSchema, stageDraftProposalSchema } from '../src/index.js';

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
  it('阶段定向请求必须同时指定模式、任务版本与阶段', () => {
    const base = {requestId:'11111111-1111-4111-8111-111111111111',text:'整理研究',provider:'qwen'};
    expect(conversationRequestSchema.safeParse({...base,mode:'stage-draft'}).success).toBe(false);
    expect(conversationRequestSchema.safeParse({...base,taskId:'task_1'}).success).toBe(false);
    expect(conversationRequestSchema.safeParse({...base,mode:'stage-draft',taskId:'task_1',taskVersion:2,stage:'research'}).success).toBe(true);
  });
  it('拒绝空来源、越界正文和可疑敏感字段', () => {
    for (const change of [{sourceArtifacts:[]},{content:'文'.repeat(16001)},{content:'sk-syntheticvalue123'},{content:'Bearer abcdefghijkl'},{allowedTools:['workspace.write']},{previousArtifactId:undefined}])
      expect(stageDraftProposalSchema.safeParse({...proposal,...change}).success).toBe(false);
  });
});
