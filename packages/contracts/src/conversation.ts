import { z } from "zod";
import { workProposalSchema, proposalChecksumSchema } from "./work-proposals.js";
import { stageDraftSchema, stageDraftProposalSchema, stageDraftContextSchema } from "./stage-drafts.js";

export const conversationProjectIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,120}$/);
export const conversationRequestSchema = z
  .object({
    requestId: z.string().uuid(),
    text: z.string().trim().min(1).max(4000),
    provider: z.enum(["codex", "qwen"]),
    mode: z.enum(["work-proposal", "stage-draft"]).optional(),
    taskId: z.string().max(120).optional(),
    taskVersion: z.number().int().positive().optional(),
    stage: stageDraftSchema.optional(),
    modelRef: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[A-Za-z0-9._:/-]+$/)
      .optional(),
  })
  .strict();
export const conversationContextSchema = z
  .object({
    projectId: conversationProjectIdSchema,
    name: z.string().max(200),
    goal: z.string().max(2000),
    stageDraftContext: stageDraftContextSchema.optional(),
    tasks: z
      .array(
        z
          .object({
            id: z.string().max(120),
            title: z.string().max(200),
            goal: z.string().max(2000).optional(),
            stage: z.string().max(40),
            status: z.string().max(40),
            version: z.number().int().positive().optional(),
            approvedArtifacts: z.array(z.object({
              artifactId: z.string().max(200),
              type: z.string().max(40),
              version: z.number().int().positive(),
              checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
              content: z.string().max(12000).optional(),
            }).strict()).max(20).optional(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
export const conversationTurnSchema = z
  .object({
    id: z.string().uuid(),
    requestId: z.string().uuid(),
    fingerprint: z.string().length(64),
    text: z.string().max(4000),
    provider: z.enum(["codex", "qwen"]),
    modelRef: z.string().max(120).optional(),
    status: z.enum(["running", "completed", "failed", "cancelled"]),
    reply: z.string().max(16000).optional(),
    mode: z.enum(["work-proposal", "stage-draft"]).optional(),
    proposal: workProposalSchema.optional(),
    proposalChecksum: proposalChecksumSchema.optional(),
    stageDraft: stageDraftProposalSchema.optional(),
    stageDraftChecksum: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
    errorCode: z
      .enum([
        "CONVERSATION_FAILED",
        "CONVERSATION_TIMEOUT",
        "CONVERSATION_INTERRUPTED",
        "CONVERSATION_READ_ONLY",
        "CONVERSATION_PROPOSAL_INVALID",
      ])
      .optional(),
    createdAt: z.string().datetime(),
    finishedAt: z.string().datetime().optional(),
  })
  .strict();
export const conversationSnapshotSchema = z
  .object({
    projectId: conversationProjectIdSchema,
    turns: z.array(conversationTurnSchema).max(40),
  })
  .strict();
export type ConversationRequest = z.infer<typeof conversationRequestSchema>;
export type ConversationContext = z.infer<typeof conversationContextSchema>;
export type ConversationTurn = z.infer<typeof conversationTurnSchema>;
export type ConversationSnapshot = z.infer<typeof conversationSnapshotSchema>;
