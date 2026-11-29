# 项目经理阶段草稿：使用与验收

## 本轮能力

已有“工作提案 → 创建目标和问题确认草稿”之后，项目经理现在能够为已有任务生成研究、设计、结构和计划的当前阶段草稿。生成、确认保存、批准、推进阶段是四个独立动作。没有任何一步会自动启动代码执行。

## 操作流程

1. 进入正式项目工作台，完成问题确认的审批，并手动推进任务至研究阶段。
2. 在任务页面点击“生成研究分析草稿”（其他阶段显示对应名称），或在项目对话的“本次意图”选择“生成阶段草稿”，再选择工作目标。
3. 选择已配置的 Qwen 或 Codex，描述本阶段期望整理的内容并点击“生成阶段草稿”。仅这一步调用模型，可能产生费用。
4. 阅读卡片中的全文、目标任务版本和已批准上游依据。需要修改时补充要求重新生成；客户端不能替换保存版本正文。
5. 点击“确认保存草稿”，系统复核来源和版本后创建 `draft/pending` 工件。
6. 点击“进入草稿审批”，在正式决策详情读取并校验正文，再显式批准。
7. 单独处理“推进阶段”决策，进入下一阶段。按此流程逐步完成设计、结构和计划。

计划批准并推进至开发阶段后，仍需在现有执行入口配置授权工作区并显式启动运行。本轮不创建 Session、Run，不增加工具权限。

| 当前任务阶段 | 生成目标 | 必须最新且已批准的上游 |
| --- | --- | --- |
| `research` 研究 | 研究草稿 | 问题确认 |
| `design` 设计 | 设计草稿 | 问题确认、研究 |
| `structure` 结构 | 结构草稿 | 问题确认、研究、设计 |
| `plan` 计划 | 计划草稿 | 问题确认、研究、设计、结构 |

任务必须为 `active`。处于问题确认阶段的任务先完成工作提案/人工问题确认与批准推进；开发、验证、评审、交付阶段不提供本入口。

## 版本、恢复与并发

- 生成时由控制面在任务锁内读取任务版本、上游批准全链和同阶段最新工件 ID。网关仅把服务端构造的上下文传给 Daemon。
- 确认时从私有历史读取完成的回合，校验规范化正文 checksum，不接受浏览器自报正文或来源。
- 控制面在同一数据库事务中检查任务归属、active 状态、任务版本、阶段、完整上游 checksum 和同阶段最新 ID，随后复用 Artifact 领域服务保存。
- 生成后任务推进、上游新版本或同阶段新版本都会使尚未保存的旧草稿确认返回 409。请刷新项目资料并重新生成，不能覆盖新版本。
- 已成功确认的同一来源回合优先执行持久幂等重放；即使原响应丢失或任务之后已推进，仍返回原 Artifact，不重复创建。
- 页面刷新可以恢复私有对话历史中的草稿。历史仍沿用最近 40 回合窗口；超出窗口的未确认草稿不保证恢复。已保存工件由控制面持久化。
- 取消、失败、模型非法 JSON、来源不符或安全校验失败的回合不提供可确认草稿。不会自动重试模型调用。
- 确认成功后如果资料同步失败，保留保存结果并提示稍后重试审批入口；迟到请求不能覆盖用户离开后的导航。

## 模型与数据边界

- Codex 继续使用原生 App Server，Qwen 使用现有官方适配器。工具列表为空，不改成模型直连，不允许模型写文件、批准或创建运行。
- 上游每项最多发送 3000 字符，最多 4 项，并明确告知模型这是有界节选。生成正文最长 16000 字符，完整 JSON 仍受 32000 字符回合输出限制。
- 研究草稿只整理已有资料、假设和验证计划，没有外部搜索工具；模型必须明确区分事实和待验证事项，不能声称已完成外部研究。
- 凭证和服务 URL 只通过已有密钥链引用解析到内存，不进入 Prompt、业务事件、工件和普通日志。
- 生成的 JSON、解码后文本、来源标识及实际已解析凭证均经过校验，输出 URL、凭证模式、错误任务版本或来源时拒绝保存回合草稿。
- 私有历史保留用户问题与生成结果，不保存完整系统 Prompt、完整项目上下文或工具输出。控制面事件和审计仅记录安全标识、阶段与 checksum，不包含正文。Temporal 不参与本轮生成。

## 接口

| 方法和路径 | 输入/输出 | 认证与错误 |
| --- | --- | --- |
| `POST /local-api/projects/:projectId/conversation/turns` | `{ requestId, text, provider, modelRef?, mode: "stage-draft", taskId, taskVersion, stage }`；202 返回历史快照 | 同源 JSON、CSRF；请求不允许传上下文、正文或权限 |
| `POST /local-api/projects/:projectId/tasks/:taskId/stage-drafts/accept` | `{ turnId, taskId, taskVersion, proposalChecksum, confirmed: true }`；201 返回来源、任务 ID 和待审批 Artifact | 同源 JSON、CSRF；不匹配或旧版本 409，资源不存在 404，未知错误固定提示 |
| `GET /api/projects/:projectId/tasks/:taskId/stage-drafts/context` | 返回 `StageDraftContext`，含任务和上游节选 | Console Bearer，仅可信本机服务使用 |
| `POST /api/projects/:projectId/tasks/:taskId/stage-drafts/accept` | `StageDraftPersistRequest`，来源回合及服务端读取的完整草稿；201 同来源重放或新保存 | Console Bearer，事务校验；通用浏览器代理禁止直接访问此专用入口 |

共享 Schema 在 `packages/contracts/src/stage-drafts.ts`，控制面 OpenAPI 已同步。未新增数据库表或迁移。

## 验证结果

环境：Node.js 24.22.3、本机 Chrome、真实 PostgreSQL。模型使用明确标记“离线验收”的 RuntimeAdapter 夹具，未调用付费模型。

| 范围 | 结果 |
| --- | --- |
| 全仓无缓存构建、类型和静态检查 | 33/33 任务通过 |
| 共享契约及 OpenAPI/Proto | 64 项通过 |
| Agent Runtime 全包回归 | 67 项通过 |
| Daemon 回归 | 162 项通过 |
| 正式界面、网关、真实 IPC | 110 项通过 |
| 受影响控制面、阶段门禁与工件真实数据库回归 | 54 项通过，其中新增阶段草稿 13 项 |
| 合计 | 457 项通过，无失败、无跳过 |
| 独立只读评审 | `approve`，无未解决 P1/P2 |
| 真实浏览器 | 四阶段闭环和异常恢复通过，四屏宽无页面溢出，`pageerror=0` |

Daemon 回归显式排除了本轮无关的 `test/cloud/*.integration.test.ts` Docker 专项，未将这些用例计入通过数。没有把本轮定向回归称为全仓所有测试。

先红后绿覆盖了：缺失契约、缺失阶段回合、模型来源/凭证不符、界面入口和确认请求、控制面路由及版本竞争。浏览器另外验证了：同阶段新版本使旧草稿失效、非法输出无卡片、取消无工件、确认响应丢失的幂等重放、刷新历史再次确认，以及研究→设计→结构→计划→开发的逐项人工审批链。最终没有为该任务创建执行 Session。

```bash
pnpm exec turbo run build typecheck lint --force --output-logs=errors-only
pnpm --filter @titan/contracts exec vitest run --maxWorkers=1
pnpm --filter @titan/agent-runtime exec vitest run --maxWorkers=1
pnpm --filter @titan/daemon exec vitest run --exclude 'test/cloud/*.integration.test.ts' --maxWorkers=1 --testTimeout=30000
pnpm --filter @titan/web-console exec vitest run --maxWorkers=1 --testTimeout=30000
DATABASE_URL=postgresql://titan:titan@127.0.0.1:55432/titan pnpm --filter @titan/control-plane exec vitest run test/stage-drafts.integration.test.ts test/work-proposals.integration.test.ts test/gates.integration.test.ts test/artifact-content.integration.test.ts test/artifacts.integration.test.ts test/artifact-content-race.test.ts --maxWorkers=1 --testTimeout=30000 --hookTimeout=30000
node packages/contracts/openapi/generate.mjs --check
```

浏览器使用 `apps/web-console/test/fixtures/manager-server.mjs` 和 `apps/web-console/test/stage-draft-browser-smoke.py`，端口 5177/3341，历史位于隔离的 `.titan/manager-browser-history/`。夹具不会作为真实模型回复写入正式历史。截图工件为 `stage-draft-375.png`、`stage-draft-768.png`、`stage-draft-1024.png`、`stage-draft-1440.png`。

```bash
python3 /Users/zhanghai/.claude/skills/webapp-testing/scripts/with_server.py \
  --server "node apps/web-console/test/fixtures/manager-server.mjs" --port 5177 -- \
  /tmp/titan-product-browser-env/bin/python apps/web-console/test/stage-draft-browser-smoke.py
```

## 后续范围

当前交付覆盖准备阶段的生成与审阅，不具备外部检索、自动工程实施或多 Agent 自主编排。下一切片可在计划已批准、工作区与工具授权明确之后，连接执行委派、结果汇总和交付评审；继续保留人工门禁。
