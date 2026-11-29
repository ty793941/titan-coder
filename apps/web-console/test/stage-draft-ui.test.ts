// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationTurn } from "@titan/contracts";
import StageDraftCard from "../src/components/product/StageDraftCard.vue";
import ManagerConversation from "../src/components/product/ManagerConversation.vue";
import TaskWorkspace from "../src/components/TaskWorkspace.vue";
import App from "../src/App.vue";
import { api, ApiError, createConsoleApi } from "../src/api";
import type { StageDraftAccepted } from "../src/api";
import type { ConsoleState, Task } from "../src/types";

const task: Task = {
  id: "task-research",
  projectId: "project-test",
  title: "退款研究",
  goal: "减少咨询",
  acceptanceCriteria: ["进度可查"],
  priority: "medium",
  stage: "research",
  status: "active",
  version: 2,
  createdAt: "2026-11-28T10:00:00Z",
};
const local = {
  csrfToken: "local-csrf",
  workspaceRoot: "/workspace",
  platform: "darwin",
  controlPlane: { reachable: true },
  daemon: { running: true },
  credentials: [
    {
      provider: "qwen" as const,
      configured: true,
      credentialRef: "keychain://qwen",
    },
  ],
};
const turn: ConversationTurn = {
  id: "11111111-1111-4111-8111-111111111111",
  requestId: "22222222-2222-4222-8222-222222222222",
  fingerprint: "a".repeat(64),
  text: "研究退款流程",
  provider: "qwen",
  status: "completed",
  mode: "stage-draft",
  createdAt: task.createdAt,
  stageDraftChecksum: `sha256:${"a".repeat(64)}`,
  stageDraft: {
    taskId: task.id,
    taskVersion: 2,
    stage: "research",
    title: "退款研究草稿",
    content: "# 研究\n<img src=x onerror=alert(1)>\n未知事项待确认。",
    sourceArtifacts: [
      {
        artifactId: "questions-approved",
        checksum: `sha256:${"b".repeat(64)}`,
      },
    ],
    previousArtifactId: "research-old",
  },
};
const saved: StageDraftAccepted = {
  sourceTurnId: turn.id,
  proposalChecksum: turn.stageDraftChecksum!,
  taskId: task.id,
  artifact: {
    artifactId: "research-new",
    type: "research",
    version: 2,
    status: "draft",
    reviewState: "pending",
    checksum: `sha256:${"c".repeat(64)}`,
    sourceArtifacts: ["questions-approved"],
    uri: "artifact://research-new",
  },
};
const state: ConsoleState = {
  projects: [{ id: task.projectId, name: "退款项目", goal: "减少咨询" }],
  tasks: [task],
  sessions: [],
  runs: [],
  daemons: [],
};

beforeEach(() => {
  vi.spyOn(api, "conversation").mockResolvedValue({
    projectId: task.projectId,
    turns: [],
  });
  vi.spyOn(api, "acceptStageDraft").mockResolvedValue(saved);
});

describe("阶段草稿人工确认", () => {
  it("展示全文、上游依据与替换版本，确认只提交私有历史引用并导航审批", async () => {
    const approve = vi.spyOn(api, "approveArtifact");
    const wrapper = mount(StageDraftCard, {
      props: { projectId: task.projectId, turn, csrfToken: local.csrfToken },
    });
    expect(wrapper.text()).toContain("退款研究草稿");
    expect(wrapper.text()).toContain("questions-approved");
    expect(wrapper.text()).toContain(
      turn.stageDraft!.sourceArtifacts[0]!.checksum,
    );
    expect(wrapper.text()).toContain("research-old");
    expect(wrapper.text()).toContain("未知事项待确认");
    expect(wrapper.find("img").exists()).toBe(false);
    expect(api.acceptStageDraft).not.toHaveBeenCalled();
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    expect(api.acceptStageDraft).toHaveBeenCalledWith(
      task.projectId,
      {
        turnId: turn.id,
        taskId: task.id,
        taskVersion: 2,
        proposalChecksum: turn.stageDraftChecksum,
        confirmed: true,
      },
      local.csrfToken,
    );
    expect(wrapper.text()).toContain("已保存，等待审批");
    expect(approve).not.toHaveBeenCalled();
    expect(wrapper.emitted("accepted")?.[0]).toEqual([saved]);
    await wrapper.get('[data-action="review-stage-draft"]').trigger("click");
    expect(wrapper.emitted("review")?.[0]).toEqual(["research-new"]);
    wrapper.unmount();
  });
  it("确认响应丢失用完全相同的参数重试，冲突则阻止旧版本并要求刷新", async () => {
    const accept = vi
      .spyOn(api, "acceptStageDraft")
      .mockRejectedValueOnce(
        new ApiError(503, "CONTROL_PLANE_UNAVAILABLE", "private-secret"),
      );
    const wrapper = mount(StageDraftCard, {
      props: { projectId: task.projectId, turn, csrfToken: local.csrfToken },
    });
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).not.toContain("private-secret");
    accept.mockRejectedValueOnce(
      new ApiError(409, "VERSION_CONFLICT", "private-body"),
    );
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    expect(accept.mock.calls[0]).toEqual(accept.mock.calls[1]);
    expect(
      wrapper.get('[data-action="accept-stage-draft"]').attributes("disabled"),
    ).toBeDefined();
    await wrapper
      .findAll("button")
      .find((button) => button.text().includes("重新读取历史"))!
      .trigger("click");
    expect(wrapper.emitted("reload")).toHaveLength(1);
    wrapper.unmount();
  });
  it.each(["running", "failed", "cancelled"] as const)(
    "%s 不能确认",
    (status) => {
      const wrapper = mount(StageDraftCard, {
        props: {
          projectId: task.projectId,
          turn: { ...turn, status },
          csrfToken: local.csrfToken,
        },
      });
      expect(wrapper.find('[data-action="accept-stage-draft"]').exists()).toBe(
        false,
      );
      wrapper.unmount();
    },
  );
  it("无CSRF不能确认，非法checksum不能展示可确认卡", () => {
    const wrapper = mount(StageDraftCard, {
      props: { projectId: task.projectId, turn },
    });
    expect(
      wrapper.get('[data-action="accept-stage-draft"]').attributes("disabled"),
    ).toBeDefined();
    wrapper.unmount();
    const invalid = mount(StageDraftCard, {
      props: {
        projectId: task.projectId,
        turn: { ...turn, stageDraftChecksum: "bad" },
      },
    });
    expect(invalid.find('[data-action="accept-stage-draft"]').exists()).toBe(
      false,
    );
    invalid.unmount();
  });
  it("卸载后迟到保存结果不发出导航事件", async () => {
    let finish!: (value: StageDraftAccepted) => void;
    vi.spyOn(api, "acceptStageDraft").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = mount(StageDraftCard, {
      props: { projectId: task.projectId, turn, csrfToken: local.csrfToken },
    });
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    expect(
      wrapper.get('[data-action="accept-stage-draft"]').attributes("disabled"),
    ).toBeDefined();
    wrapper.unmount();
    finish(saved);
    await flushPromises();
    expect(wrapper.emitted("accepted")).toBeUndefined();
  });
  it("本机API编码路径、携带CSRF且白名单提交确认字段", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(saved), { status: 200 }));
    await createConsoleApi().acceptStageDraft(
      "project/test",
      {
        turnId: turn.id,
        taskId: "task/test",
        taskVersion: 2,
        proposalChecksum: turn.stageDraftChecksum!,
        confirmed: true,
        content: "替换正文",
      } as never,
      local.csrfToken,
    );
    expect(fetcher.mock.calls[0]![0]).toBe(
      "/local-api/projects/project%2Ftest/tasks/task%2Ftest/stage-drafts/accept",
    );
    const init = fetcher.mock.calls[0]![1]!;
    expect(init.headers).toMatchObject({ "X-Titan-CSRF": local.csrfToken });
    expect(JSON.parse(init.body as string)).toEqual({
      turnId: turn.id,
      taskId: "task/test",
      taskVersion: 2,
      proposalChecksum: turn.stageDraftChecksum,
      confirmed: true,
    });
  });
});

describe("阶段草稿对话", () => {
  it.each(["research", "design", "structure", "plan"] as const)(
    "发送当前%s阶段与task版本，相同输入复用请求，版本改变重新生成请求",
    async (stage) => {
      const selected = { ...task, stage };
      const send = vi
        .spyOn(api, "sendConversation")
        .mockRejectedValue(new ApiError(0, "NETWORK_UNAVAILABLE", "lost"));
      const wrapper = mount(ManagerConversation, {
        props: {
          projectId: task.projectId,
          local,
          tasks: [selected],
          initialTask: selected,
          initialMode: "stage-draft",
        },
      });
      await flushPromises();
      await wrapper.get("textarea").setValue(turn.text);
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      expect(send.mock.calls[0]![1]).toEqual({
        requestId: expect.any(String),
        text: turn.text,
        provider: "qwen",
        mode: "stage-draft",
        taskId: task.id,
        taskVersion: 2,
        stage,
      });
      expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
      await wrapper.setProps({ tasks: [{ ...selected, version: 3 }] });
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      expect(send.mock.calls[2]![1].taskVersion).toBe(3);
      expect(send.mock.calls[2]![1].requestId).not.toBe(
        send.mock.calls[1]![1].requestId,
      );
      await wrapper.get("#manager-mode").setValue("question");
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      expect(send.mock.calls[3]![1]).toEqual({
        requestId: expect.any(String),
        text: turn.text,
        provider: "qwen",
      });
      await wrapper.get("#manager-mode").setValue("work-proposal");
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      expect(send.mock.calls[4]![1]).toEqual({
        requestId: expect.any(String),
        text: turn.text,
        provider: "qwen",
        mode: "work-proposal",
      });
      wrapper.unmount();
    },
  );
  it("项目对话只允许选择本项目active阶段任务，未选择不能发送", async () => {
    const send = vi.spyOn(api, "sendConversation");
    const wrapper = mount(ManagerConversation, {
      props: {
        projectId: task.projectId,
        local,
        tasks: [
          task,
          { ...task, id: "questions", stage: "questions" },
          { ...task, id: "implement", stage: "implement" },
          { ...task, id: "closed", status: "completed" },
          { ...task, id: "foreign", projectId: "other" },
        ],
      },
    });
    await flushPromises();
    await wrapper.get("#manager-mode").setValue("stage-draft");
    expect(
      wrapper
        .get("#manager-task")
        .findAll("option")
        .map((option) => option.attributes("value")),
    ).toEqual(["", task.id]);
    await wrapper.get("textarea").setValue(turn.text);
    await wrapper.get("form").trigger("submit");
    expect(send).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("上游");
    expect(wrapper.text()).toContain("可能产生费用");
    wrapper.unmount();
  });
  it("历史刷新恢复可确认卡，失败与取消回合不展示确认", async () => {
    vi.spyOn(api, "conversation").mockResolvedValue({
      projectId: task.projectId,
      turns: [
        turn,
        { ...turn, id: "failed", status: "failed" },
        { ...turn, id: "cancelled", status: "cancelled" },
      ],
    });
    const wrapper = mount(ManagerConversation, {
      props: { projectId: task.projectId, local, tasks: [task] },
    });
    await flushPromises();
    expect(wrapper.findAll('[data-action="accept-stage-draft"]')).toHaveLength(
      1,
    );
    expect(api.acceptStageDraft).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("未知事项待确认");
    wrapper.unmount();
  });
  it("服务端拒绝缺少上游批准时解释补救步骤，不显示私有错误或可确认卡", async () => {
    vi.spyOn(api, "sendConversation").mockRejectedValue(
      new ApiError(409, "APPROVAL_REQUIRED", "private upstream body"),
    );
    const wrapper = mount(ManagerConversation, {
      props: {
        projectId: task.projectId,
        local,
        tasks: [task],
        initialTask: task,
        initialMode: "stage-draft",
      },
    });
    await flushPromises();
    await wrapper.get("textarea").setValue(turn.text);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("上游");
    expect(wrapper.get('[role="alert"]').text()).toContain("批准");
    expect(wrapper.text()).not.toContain("private upstream body");
    expect(wrapper.find('[data-action="accept-stage-draft"]').exists()).toBe(
      false,
    );
    wrapper.unmount();
  });
  it("切换工作目标更换请求ID，任务失去active状态后不能继续发送", async () => {
    const other = {
      ...task,
      id: "task-other",
      stage: "plan" as const,
      version: 8,
    };
    const send = vi
      .spyOn(api, "sendConversation")
      .mockRejectedValue(new ApiError(0, "NETWORK_UNAVAILABLE", "lost"));
    const wrapper = mount(ManagerConversation, {
      props: {
        projectId: task.projectId,
        local,
        tasks: [task, other],
        initialTask: task,
        initialMode: "stage-draft",
      },
    });
    await flushPromises();
    await wrapper.get("textarea").setValue(turn.text);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    await wrapper.get("#manager-task").setValue(other.id);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(send.mock.calls[1]![1]).toMatchObject({
      taskId: other.id,
      taskVersion: 8,
      stage: "plan",
    });
    expect(send.mock.calls[1]![1].requestId).not.toBe(
      send.mock.calls[0]![1].requestId,
    );
    await wrapper.setProps({
      tasks: [task, { ...other, status: "completed" }],
    });
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(send).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
  it("停止生成不会遗留可确认卡，刷新重读仍恢复取消历史", async () => {
    const cancelled = { ...turn, status: "cancelled" as const };
    vi.spyOn(api, "conversation")
      .mockResolvedValueOnce({
        projectId: task.projectId,
        turns: [{ ...turn, status: "running" }],
      })
      .mockResolvedValue({ projectId: task.projectId, turns: [cancelled] });
    const cancel = vi
      .spyOn(api, "cancelConversation")
      .mockResolvedValue({ projectId: task.projectId, turns: [cancelled] });
    const wrapper = mount(ManagerConversation, {
      props: { projectId: task.projectId, local, tasks: [task] },
    });
    await flushPromises();
    await wrapper
      .findAll("button")
      .find((button) => button.text().includes("停止回复"))!
      .trigger("click");
    await flushPromises();
    expect(cancel).toHaveBeenCalledWith(
      task.projectId,
      turn.id,
      local.csrfToken,
    );
    await wrapper.get('[aria-label="刷新对话历史"]').trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("本轮回复已停止");
    expect(wrapper.find('[data-action="accept-stage-draft"]').exists()).toBe(
      false,
    );
    wrapper.unmount();
  });
});

describe("任务页阶段草稿入口与审批导航", () => {
  beforeEach(async () => {
    window.location.hash = `#/tasks/${task.id}`;
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.spyOn(api, "state").mockResolvedValue(state);
    vi.spyOn(api, "localStatus").mockResolvedValue(local);
    vi.spyOn(api, "artifacts").mockResolvedValue([saved.artifact]);
    vi.spyOn(api, "content").mockResolvedValue({
      content: "# 研究",
      checksum: saved.artifact.checksum,
      bytes: 10,
      format: "markdown",
    });
  });
  it("任务深链接可打开专属面板并传入当前任务，保存后刷新失败保留卡片，再试进入审批", async () => {
    vi.spyOn(api, "conversation").mockResolvedValue({
      projectId: task.projectId,
      turns: [turn],
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-action="generate-stage-draft"]').trigger("click");
    await flushPromises();
    expect(
      wrapper.findComponent(ManagerConversation).props("initialTask"),
    ).toEqual(task);
    expect(
      wrapper.findComponent(ManagerConversation).props("initialMode"),
    ).toBe("stage-draft");
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    vi.spyOn(api, "state").mockRejectedValueOnce(
      new ApiError(503, "NETWORK_UNAVAILABLE", "private"),
    );
    await wrapper.get('[data-action="review-stage-draft"]').trigger("click");
    await flushPromises();
    expect(window.location.hash).toBe(`#/tasks/${task.id}`);
    expect(wrapper.text()).toContain("资料尚未同步");
    await wrapper.get('[data-action="review-stage-draft"]').trigger("click");
    await flushPromises();
    expect(window.location.hash).toBe(
      "#/decisions/review_artifact%3Aresearch-new",
    );
    wrapper.unmount();
  });
  it("审批导航等待刷新期间离开任务，迟到结果不导航回来", async () => {
    vi.spyOn(api, "conversation").mockResolvedValue({
      projectId: task.projectId,
      turns: [turn],
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-action="generate-stage-draft"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    let finish!: (value: ConsoleState) => void;
    vi.spyOn(api, "state").mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await wrapper.get('[data-action="review-stage-draft"]').trigger("click");
    window.location.hash = "#/projects";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    finish(state);
    await flushPromises();
    expect(window.location.hash).toBe("#/projects");
    wrapper.unmount();
  });
  it.each(["questions", "implement"] as const)(
    "%s阶段不提供提前生成入口",
    (stage) => {
      const wrapper = mount(TaskWorkspace, {
        props: { task: { ...task, stage }, artifacts: [] },
      });
      expect(
        wrapper.find('[data-action="generate-stage-draft"]').exists(),
      ).toBe(false);
      wrapper.unmount();
    },
  );
  it("项目级对话收到项目任务列表", async () => {
    window.location.hash = `#/projects/${task.projectId}`;
    const wrapper = mount(App);
    await flushPromises();
    await wrapper
      .findAll("button")
      .find((button) => button.text().includes("询问项目经理"))!
      .trigger("click");
    expect(wrapper.findComponent(ManagerConversation).props("tasks")).toEqual([
      task,
    ]);
    wrapper.unmount();
  });
  it("保存的草稿审批状态已变化时导航交付物，不假称待审批", async () => {
    vi.spyOn(api, "conversation").mockResolvedValue({
      projectId: task.projectId,
      turns: [turn],
    });
    const wrapper = mount(App);
    await flushPromises();
    await wrapper.get('[data-action="generate-stage-draft"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-action="accept-stage-draft"]').trigger("click");
    await flushPromises();
    vi.spyOn(api, "artifacts").mockResolvedValue([
      { ...saved.artifact, status: "approved", reviewState: "approved" },
    ]);
    await wrapper.get('[data-action="review-stage-draft"]').trigger("click");
    await flushPromises();
    expect(window.location.hash).toBe("#/deliveries");
    expect(wrapper.text()).toContain("审批状态可能已变化");
    wrapper.unmount();
  });
});
