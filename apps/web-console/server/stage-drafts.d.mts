export function stageDraftContext(options: { controlPlaneUrl: string; consoleToken: string }, projectId: string, input: unknown): Promise<import('@titan/contracts').StageDraftContext>;
export function acceptStageDraft(options: { projectId: string; taskId: string; input: unknown; conversations: any; controlPlaneUrl: string; consoleToken: string }): Promise<unknown>;
