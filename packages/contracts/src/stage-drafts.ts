import { z } from 'zod';

export const stageDraftSchema = z.enum(['research', 'design', 'structure', 'plan']);
const checksum = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const sensitiveText = /(?:https?|wss?):\/\/|(?:api[_-]?key|token|secret|password)\s*[:=]|-----BEGIN [^-]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i;
const safeText = (max: number) => z.string().trim().min(1).max(max).refine(value => !sensitiveText.test(value), '阶段草稿不得包含凭证或 URL');

export const stageDraftProposalSchema = z.object({
  taskId: z.string().trim().min(1).max(120),
  taskVersion: z.number().int().positive(),
  stage: stageDraftSchema,
  title: safeText(160),
  content: safeText(1_048_576),
  sourceArtifacts: z.array(z.object({ artifactId: z.string().trim().min(1).max(200), checksum }).strict()).max(20),
}).strict();

export const stageDraftAcceptSchema = z.object({
  turnId: z.string().uuid(),
  taskId: z.string().trim().min(1).max(120),
  taskVersion: z.number().int().positive(),
  proposalChecksum: checksum,
  confirmed: z.literal(true),
}).strict();

export type StageDraft = z.infer<typeof stageDraftProposalSchema>;
export type StageDraftAccept = z.infer<typeof stageDraftAcceptSchema>;
