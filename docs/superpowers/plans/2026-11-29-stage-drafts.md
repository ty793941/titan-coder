# 阶段草稿与项目推进闭环实施计划

> 执行方式：在独立 worktree 中按任务逐项实现、测试和评审；所有用户可见文档、提交信息和验收记录使用中文。

**目标：** 在已有项目经理工作提案闭环之后，支持项目负责人针对已有任务生成研究、设计、结构和计划草稿，经版本校验后保存为待审批 Artifact，并沿现有 QRSPI 审批链继续推进。

**架构：** 复用现有 ConversationDaemon、RuntimeAdapter、ArtifactService、TaskService、QRSPI 阶段门禁和正式产品对话面板。阶段草稿使用独立的本机对话模式和有界 Proposal 结构；服务端从 Control Plane 查询真实任务及最新已批准上游工件，不接受浏览器提交的任务快照或替换正文。确认保存通过专用回环接口执行原子版本检查，再调用现有 Artifact 创建事务；保存结果不会自动批准、创建 Session 或启动 Run。

**技术栈：** TypeScript、Vue 3、Zod、NestJS/Fastify Control Plane、Node IPC、Codex App Server、Qwen Adapter、Vitest、Vue Test Utils、Playwright。

---

## 最终执行记录（2026-11-29）

- [x] Task 1：阶段草稿、上下文、确认和控制面持久请求契约；严格模式和来源围栏。
- [x] Task 2：只读模型生成、私有历史、受控网关和控制面事务确认。
- [x] Task 3：正式任务及项目对话入口、全文卡片、确认重试、历史恢复和审批导航。
- [x] Task 4：457项相关回归通过、全仓33项构建/类型/静态任务通过、OpenAPI一致、真实浏览器四阶段及异常场景通过；独立评审为 `approve`。

实现时依据现有领域契约收紧以下设计，以本段和 `docs/stage-drafts.md` 为准：

- 只生成任务已进入的**当前阶段**，不生成下一阶段后越过人工推进门禁。问题确认先审批并推进研究；后续研究→设计→结构→计划均单独批准、推进。
- 原子保存必须在 Control Plane 的 task 行锁和数据库事务内完成，新增 `stage-drafts.service.ts`、`stage-drafts.controller.ts` 和真实集成测试；网关从既有 IPC 读取私有历史，未新增 Daemon HTTP 权限或确认 IPC。
- 草稿正文上限为16000字符，JSON回合上限32000字符；上游每项节选3000字符、最多4项，兼容现有回合和历史大小。`previousArtifactId` 作为同阶段版本围栏必须提供。
- 复用既有正式任务路由，在该页面展开任务定向项目经理面板，没有另建草稿路由；任务/项目切换和迟到导航继续使用现有保护。
- 本轮新增44项回归：契约4、Runtime1、Daemon1、控制面13、界面23、网关2。最终合计457项按包范围计算，详见操作说明；不宣称执行了全部Docker/Temporal专项。

下文为实施前的步骤草案，保留原始拆解以便追溯；其中下一阶段、1MiB和确认IPC描述由上述最终记录替代。

## 文件结构与职责

- `packages/contracts/src/stage-drafts.ts`：阶段草稿输入、上下文、输出、确认和错误 Schema。
- `packages/contracts/src/conversation.ts`：增加 `stage-draft` 模式及受限回合字段。
- `apps/agent-runtime/src/conversation.ts`：生成阶段草稿的只读 Prompt、JSON 解析和敏感信息校验。
- `apps/daemon/src/conversations.ts`：读取任务上下文、校验草稿来源、保存模式化回合并确认创建草稿 Artifact。
- `apps/daemon/src/conversation-cli.ts`：增加 IPC `accept-stage-draft` 操作。
- `apps/web-console/server/conversations.mjs`：增加阶段草稿生成和确认转发，服务端从控制面读取任务上下文。
- `apps/web-console/server/gateway.mjs`：增加阶段草稿确认错误映射，保持同源、CSRF 和控制面 Token 边界。
- `apps/web-console/src/api.ts`：增加生成阶段草稿、确认阶段草稿的 typed API。
- `apps/web-console/src/components/product/ManagerConversation.vue`：把项目上下文和当前任务传入面板，展示“生成阶段草稿”入口和待确认卡片。
- `apps/web-console/src/components/product/StageDraftCard.vue`：展示阶段、来源版本、正文摘要、确认和重新生成入口。
- `apps/web-console/src/components/product/ProjectSpace.vue`：从项目任务卡进入任务详情或打开项目经理草稿面板。
- `apps/web-console/src/components/TaskWorkspace.vue`：显示当前阶段可生成草稿的按钮，保留人工编辑和审批入口。
- `apps/web-console/src/product/routes.ts`：增加任务草稿深链接，保证刷新后能回到目标任务。
- `apps/web-console/test/stage-draft-api.test.ts`：网关请求契约和敏感信息测试。
- `apps/web-console/test/stage-draft-ui.test.ts`：阶段草稿卡片、确认、版本冲突和导航测试。
- `apps/agent-runtime/test/conversation.test.ts`：阶段草稿 JSON 输出、只读工具、敏感信息和非法输出测试。
- `apps/daemon/test/conversations.test.ts`：模式回合、上下文来源、确认原子性和重复请求测试。
- `apps/web-console/test/stage-draft-browser-smoke.py`：真实 Chrome + 离线模型夹具验收。
- `docs/stage-drafts.md`：使用方式、状态、接口、安全边界和验收结果。
- `docs/implementation-roadmap.md`：记录阶段草稿闭环完成边界和后续自动执行范围。

## Task 1：冻结阶段草稿契约和阶段映射

**Files:**

- Create: `packages/contracts/src/stage-drafts.ts`
- Modify: `packages/contracts/src/conversation.ts`
- Modify: `packages/contracts/src/index.ts`
- Test: `packages/contracts/test/stage-drafts.test.ts`

- [ ] **Step 1：先写失败契约测试**

覆盖 `research`、`design`、`structure`、`plan` 四个阶段；拒绝 `questions`、`implement` 和任意字符串；确认请求必须包含 `turnId`、`proposalChecksum`、`taskId`、`taskVersion`、`confirmed: true`；草稿必须包含标题、阶段、正文、目标任务版本、上游 Artifact checksum；正文和字段禁止 URL、Token、Key、Prompt 片段；限制正文 1 MiB。

```ts
import { describe, expect, it } from "vitest";
import { stageDraftProposalSchema, stageDraftAcceptSchema } from "../src/stage-drafts";

describe("阶段草稿契约", () => {
  it("接受受限阶段和完整来源", () => {
    expect(stageDraftProposalSchema.parse({
      taskId: "task_1",
      taskVersion: 4,
      stage: "research",
      title: "退款进度研究",
      content: "# 研究\n\n待验证问题：退款状态来源。",
      sourceArtifacts: [{ artifactId: "artifact_1", checksum: "sha256:" + "a".repeat(64) }],
    }).stage).toBe("research");
  });

  it("拒绝执行阶段、URL 和无来源确认", () => {
    expect(() => stageDraftProposalSchema.parse({ stage: "implement" })).toThrow();
    expect(() => stageDraftProposalSchema.parse({ stage: "research", content: "https://private" })).toThrow();
    expect(() => stageDraftAcceptSchema.parse({ taskId: "task_1", confirmed: true })).toThrow();
  });
});
```

- [ ] **Step 2：运行红灯并确认缺失契约**

运行：`pnpm --filter @titan/contracts exec vitest run test/stage-drafts.test.ts --maxWorkers=1`

预期：因阶段草稿 Schema 尚不存在而失败。

- [ ] **Step 3：实现版本化 Schema**

```ts
import { z } from "zod";

export const stageDraftSchema = z.enum(["research", "design", "structure", "plan"]);
const checksum = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const safeText = (max: number) => z.string().trim().min(1).max(max).refine(value => !/(?:https?|wss?):\/\/|(?:api[_-]?key|token|secret|password)\s*[:=]|-----BEGIN/i.test(value), "阶段草稿不得包含凭证或 URL");
export const stageDraftProposalSchema = z.object({
  taskId: z.string().max(120),
  taskVersion: z.number().int().positive(),
  stage: stageDraftSchema,
  title: safeText(160),
  content: safeText(1_048_576),
  sourceArtifacts: z.array(z.object({ artifactId: z.string().max(200), checksum }).strict()).max(20),
}).strict();
export const stageDraftAcceptSchema = z.object({
  turnId: z.string().uuid(),
  taskId: z.string().max(120),
  taskVersion: z.number().int().positive(),
  proposalChecksum: checksum,
  confirmed: z.literal(true),
}).strict();
export type StageDraft = z.infer<typeof stageDraftProposalSchema>;
```

- [ ] **Step 4：接入 Conversation 模式并导出**

把 `conversationRequestSchema.mode` 扩展为 `work-proposal | stage-draft`，回合允许保存 `stageDraft` 和 `stageDraftChecksum`，导出所有新 Schema；保留普通问答和工作提案的兼容行为。

- [ ] **Step 5：运行契约测试和构建**

运行：`pnpm --filter @titan/contracts exec vitest run test/stage-drafts.test.ts test/work-proposals.test.ts --maxWorkers=1 && pnpm --filter @titan/contracts build`

预期：阶段草稿和原有工作提案测试全部通过。

- [ ] **Step 6：提交契约**

```bash
git add packages/contracts/src packages/contracts/test/stage-drafts.test.ts
git commit -m "新增：冻结阶段草稿契约"
```

## Task 2：实现只读模型阶段草稿生成和本机确认

**Files:**

- Modify: `apps/agent-runtime/src/conversation.ts`
- Modify: `apps/daemon/src/conversations.ts`
- Modify: `apps/daemon/src/conversation-cli.ts`
- Modify: `apps/web-console/server/conversations.mjs`
- Modify: `apps/web-console/server/gateway.mjs`
- Test: `apps/agent-runtime/test/conversation.test.ts`
- Test: `apps/daemon/test/conversations.test.ts`
- Test: `apps/web-console/test/stage-draft-api.test.ts`

- [ ] **Step 1：写生成与确认红灯测试**

测试模型只收到任务目标、阶段、已批准上游工件的摘要/正文上限和最近已完成阶段；不收到凭证、Workspace、完整 Checkpoint 或工具输出。模型返回非法 JSON、URL、敏感字段或错误阶段时回合进入 `CONVERSATION_PROPOSAL_INVALID`。确认时旧任务版本或上游 checksum 不匹配返回 `CONVERSATION_PROPOSAL_CONFLICT`；相同 `turnId + checksum` 重试返回同一个 Artifact；不同 checksum 禁止覆盖。

- [ ] **Step 2：运行红灯**

运行：`pnpm --filter @titan/agent-runtime exec vitest run test/conversation.test.ts --maxWorkers=1 && pnpm --filter @titan/daemon exec vitest run test/conversations.test.ts --maxWorkers=1 && pnpm --filter @titan/web-console exec vitest run test/stage-draft-api.test.ts --maxWorkers=1`

预期：因 `stage-draft` mode、确认操作和接口不存在而失败。

- [ ] **Step 3：增加阶段生成 Prompt 和严格解析**

在 `runConversation` 增加 `mode === "stage-draft"` 分支，要求只返回：

```json
{
  "taskId": "task_x",
  "taskVersion": 4,
  "stage": "research",
  "title": "退款进度研究",
  "content": "# 研究\n...",
  "sourceArtifacts": [{ "artifactId": "artifact_x", "checksum": "sha256:..." }]
}
```

解析后用 `stageDraftProposalSchema` 校验 checksum、阶段、文本敏感信息和任务版本。生成结果只写入本机私有对话历史，确认前不创建任务、Artifact、Session 或 Run。

- [ ] **Step 4：从控制面构造真实上下文**

网关接收 `taskId` 和阶段，使用 Console Token 从 `/api/console/state` 找到任务及其项目，再读取任务 Artifact 列表；只向 Daemon 发送安全的任务摘要和已批准上游版本。客户端不能提交替换后的任务目标、Artifact 正文或版本。

- [ ] **Step 5：实现确认原子操作**

新增 IPC `accept-stage-draft`，在 Daemon 中锁定项目任务，重新读取状态，检查：任务仍存在、`taskVersion` 相同、目标阶段等于当前阶段的下一阶段、所有 `sourceArtifacts` 仍为最新且已批准、回合 checksum 一致。通过后调用现有 `ArtifactsService` 对应入口创建草稿 Artifact；不调用 approve、不推进 Task、不创建 Run。

- [ ] **Step 6：增加回环 API 和安全错误映射**

增加 `POST /local-api/projects/:projectId/tasks/:taskId/stage-drafts/accept`，Body 仅允许 `turnId/taskId/taskVersion/proposalChecksum/confirmed`；依旧要求同源 JSON、CSRF 和 UUID/版本校验。错误码映射为固定用户提示，不返回控制面正文。

- [ ] **Step 7：运行定向测试**

运行：`pnpm --filter @titan/agent-runtime exec vitest run test/conversation.test.ts --maxWorkers=1 && pnpm --filter @titan/daemon exec vitest run test/conversations.test.ts --maxWorkers=1 && pnpm --filter @titan/web-console exec vitest run test/stage-draft-api.test.ts --maxWorkers=1`

预期：生成、敏感信息、版本冲突、重复确认和原子保存测试通过。

- [ ] **Step 8：提交运行时闭环**

```bash
git add apps/agent-runtime apps/daemon apps/web-console/server apps/web-console/test/stage-draft-api.test.ts
git commit -m "新增：支持阶段草稿生成与原子确认"
```

## Task 3：接入正式项目经理面板和阶段工作区

**Files:**

- Modify: `apps/web-console/src/api.ts`
- Modify: `apps/web-console/src/components/product/ManagerConversation.vue`
- Create: `apps/web-console/src/components/product/StageDraftCard.vue`
- Modify: `apps/web-console/src/components/product/ProjectSpace.vue`
- Modify: `apps/web-console/src/components/TaskWorkspace.vue`
- Modify: `apps/web-console/src/product/routes.ts`
- Test: `apps/web-console/test/stage-draft-ui.test.ts`

- [ ] **Step 1：写 UI 红灯测试**

覆盖：任务处于 `questions/research/design/structure/plan` 时显示“生成下一阶段草稿”；`implement`、`verify`、`delivered` 不显示生成入口；生成中禁用发送和关闭；完成后显示阶段、标题、来源版本、正文摘要和“确认保存草稿”；点击确认调用专用 API；成功后显示“已保存，等待审批”，提供“查看目标”和“进入审批”；版本冲突不导航到旧对象。

```ts
it("确认阶段草稿后只显示待审批结果", async () => {
  vi.spyOn(api, "acceptStageDraft").mockResolvedValue({ taskId: "task-1", artifactId: "artifact-1" });
  const wrapper = mount(StageDraftCard, { props: { draft, csrfToken: "csrf" } });
  await wrapper.get("button[data-action='accept-stage-draft']").trigger("click");
  expect(api.acceptStageDraft).toHaveBeenCalledWith(expect.objectContaining({ confirmed: true }));
  expect(wrapper.text()).toContain("已保存，等待审批");
  expect(wrapper.text()).not.toContain("已批准");
});
```

- [ ] **Step 2：运行 UI 红灯**

运行：`pnpm --filter @titan/web-console exec vitest run test/stage-draft-ui.test.ts --maxWorkers=1`

预期：因 typed API、阶段卡片和入口尚不存在而失败。

- [ ] **Step 3：增加 API 方法和类型**

在 `api.ts` 增加：

```ts
acceptStageDraft(projectId: string, taskId: string, input: StageDraftAcceptInput, csrfToken: string) {
  return localPost<StageDraftAccepted>(`/projects/${id(projectId)}/tasks/${id(taskId)}/stage-drafts/accept`, input, csrfToken);
}
```

错误统一走 `productErrorMessage`；不把服务端正文传给组件。

- [ ] **Step 4：实现阶段草稿卡片**

卡片展示阶段中文/英文、生成时间、目标任务版本、上游 Artifact checksum 摘要、正文纯文本预览和状态。确认按钮只在回合 completed、checksum 存在、CSRF 可用时启用；确认后禁用重复点击，等待 API 返回，不自动批准。

- [ ] **Step 5：接入项目经理对话**

在 `ManagerConversation.vue` 增加任务选择和阶段选择，默认当前项目第一个未完成任务及其下一阶段；发送请求带 `mode: "stage-draft"`、`taskId`、`stage`，但任务目标和上游版本由网关重建。普通问答模式保持现有行为。历史回合中的 `stageDraft` 使用 `StageDraftCard` 展示。

- [ ] **Step 6：接入 TaskWorkspace**

在当前任务的 QRSPI 阶段工作区提供“让项目经理整理草稿”次级入口；跳转 hash 必须保留 `taskId` 和 `stage`，刷新后仍能恢复目标任务。用户编辑中的 Artifact 仍有离开保护，生成草稿不会覆盖编辑内容。

- [ ] **Step 7：运行 UI 测试**

运行：`pnpm --filter @titan/web-console exec vitest run test/stage-draft-ui.test.ts test/manager-conversation.test.ts --maxWorkers=1 && pnpm --filter @titan/web-console typecheck`

预期：阶段入口、生成中、确认、版本冲突、普通问答兼容和离开保护测试通过。

- [ ] **Step 8：提交正式 UI 接入**

```bash
git add apps/web-console/src/api.ts apps/web-console/src/components/product apps/web-console/src/components/TaskWorkspace.vue apps/web-console/src/product/routes.ts apps/web-console/test/stage-draft-ui.test.ts
git commit -m "新增：在项目工作区审阅阶段草稿"
```

## Task 4：真实浏览器验收、文档和质量评审

**Files:**

- Create: `apps/web-console/test/stage-draft-browser-smoke.py`
- Create: `apps/web-console/test/fixtures/stage-draft-server.mjs`
- Create: `docs/stage-drafts.md`
- Modify: `docs/implementation-roadmap.md`
- Modify: `docs/formal-ui-acceptance.md`

- [ ] **Step 1：准备离线模型夹具**

夹具必须返回一个合法 `stage-draft` JSON，并支持：生成成功、非法输出、确认响应丢失、旧版本冲突和刷新恢复；夹具不得写入真实项目经理历史目录或调用付费 Provider。

- [ ] **Step 2：写浏览器流程**

真实 Chrome 覆盖：打开正式项目 → 进入已有任务 → 生成研究草稿 → 阅读正文和来源 → 确认保存 → 验证新 Artifact 为 pending/draft → 进入正式决策详情 → checksum 校验后批准 → 单独推进阶段。再验证刷新、二次确认、旧版本冲突、取消生成和 375/768/1024/1440 屏宽无横向溢出。

```python
page.get_by_role("button", name="生成下一阶段草稿").click()
page.get_by_role("button", name="确认保存草稿").click()
expect(page.get_by_text("已保存，等待审批")).to_be_visible()
page.get_by_role("button", name="进入审批").click()
expect(page.get_by_role("button", name="批准研究分析", exact=True)).to_be_enabled()
```

- [ ] **Step 3：运行浏览器验收**

运行：

```bash
TITAN_UI_PORT=5177 TITAN_CONTROL_PLANE_PORT=3341 \
python3 /Users/zhanghai/.claude/skills/webapp-testing/scripts/with_server.py \
  --server "node apps/web-console/test/fixtures/stage-draft-server.mjs" \
  --port 5177 -- /tmp/titan-product-browser-env/bin/python \
  apps/web-console/test/stage-draft-browser-smoke.py
```

预期：流程成功、`pageerror=0`、四种屏宽无横向溢出；截图保存在任务工件目录。

- [ ] **Step 4：记录中文操作和边界**

`docs/stage-drafts.md` 必须记录阶段映射、生成费用提示、保存不等于批准、版本冲突、模型输出非法、历史恢复、敏感字段边界和后续自动执行非目标。

- [ ] **Step 5：执行最终门禁**

运行：

```bash
pnpm exec turbo run build typecheck lint --force --output-logs=errors-only
pnpm --filter @titan/agent-runtime exec vitest run --maxWorkers=1
pnpm --filter @titan/daemon exec vitest run --exclude 'test/cloud/*.integration.test.ts' --maxWorkers=1 --testTimeout=30000
pnpm --filter @titan/web-console exec vitest run --maxWorkers=1 --testTimeout=30000
pnpm --filter @titan/contracts exec vitest run --maxWorkers=1
node packages/contracts/openapi/generate.mjs --check
git diff --check
```

预期：所有门禁通过，未执行的浏览器或付费模型验收必须在文档中明确记录。

- [ ] **Step 6：请求只读评审并修复 P1/P2**

评审重点：阶段来源校验、任务版本竞争、重复确认、草稿正文敏感信息、普通问答兼容、正式 UI 错误脱敏、无权限/失联恢复和是否错误创建 Run。发现 P1/P2 必须修复并重新验证。

- [ ] **Step 7：提交、合并和代理推送**

```bash
git add packages apps docs
git commit -m "新增：完成阶段草稿审阅与审批闭环"
HTTPS_PROXY=http://127.0.0.1:7890 \
HTTP_PROXY=http://127.0.0.1:7890 \
ALL_PROXY=socks5://127.0.0.1:7890 \
git push origin chore/initial-project
```

推送前排除 `docs/study.html`、`.superpowers/` 和用户原有未跟踪文件，核对本地 HEAD 与远端一致。
