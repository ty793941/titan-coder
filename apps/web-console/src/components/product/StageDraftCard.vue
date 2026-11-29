<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { ArrowRight, CheckCheck, FileText } from "lucide-vue-next";
import {
  proposalChecksumSchema,
  stageDraftProposalSchema,
} from "@titan/contracts";
import type { ConversationTurn } from "@titan/contracts";
import { api, ApiError } from "../../api";
import type { StageDraftAccepted } from "../../api";
import { productErrorMessage } from "../../product/errors";
import { stageLabel } from "../../workflow";

const props = defineProps<{
  projectId: string;
  turn: ConversationTurn;
  csrfToken?: string;
}>();
const emit = defineEmits<{
  accepted: [result: StageDraftAccepted];
  review: [id: string];
  reload: [];
}>();
const proposal = computed(() => {
  if (
    props.turn.status !== "completed" ||
    props.turn.mode !== "stage-draft" ||
    !proposalChecksumSchema.safeParse(props.turn.stageDraftChecksum).success
  )
    return undefined;
  const parsed = stageDraftProposalSchema.safeParse(props.turn.stageDraft);
  return parsed.success ? parsed.data : undefined;
});
const saving = ref(false);
const conflict = ref(false);
const error = ref("");
const result = ref<StageDraftAccepted>();
let alive = true;
onBeforeUnmount(() => {
  alive = false;
});

async function accept() {
  if (
    !proposal.value ||
    !props.csrfToken ||
    saving.value ||
    result.value ||
    conflict.value
  )
    return;
  saving.value = true;
  error.value = "";
  try {
    const saved = await api.acceptStageDraft(
      props.projectId,
      {
        turnId: props.turn.id,
        taskId: proposal.value.taskId,
        taskVersion: proposal.value.taskVersion,
        proposalChecksum: props.turn.stageDraftChecksum!,
        confirmed: true,
      },
      props.csrfToken,
    );
    if (!alive) return;
    result.value = saved;
    emit("accepted", saved);
  } catch (caught) {
    if (!alive) return;
    conflict.value = caught instanceof ApiError && caught.status === 409;
    error.value = productErrorMessage(caught);
  } finally {
    if (alive) saving.value = false;
  }
}
</script>

<template>
  <section v-if="proposal" class="stage-draft-card" aria-label="阶段草稿">
    <header>
      <span class="stage-draft-label"
        ><FileText :size="16" />{{ stageLabel(proposal.stage) }}草稿 ·
        {{ result ? "已保存" : "等待确认" }}</span
      >
      <span>任务版本 {{ proposal.taskVersion }} · {{ proposal.taskId }}</span>
    </header>
    <h3>{{ proposal.title }}</h3>
    <h4>上游批准依据</h4>
    <ul>
      <li v-for="source in proposal.sourceArtifacts" :key="source.artifactId">
        <strong>{{ source.artifactId }}</strong
        ><code>{{ source.checksum }}</code>
      </li>
    </ul>
    <p>前一工件：{{ proposal.previousArtifactId ?? "无，首次保存" }}</p>
    <details open>
      <summary>{{ stageLabel(proposal.stage) }}草稿 · 全文</summary>
      <pre>{{ proposal.content }}</pre>
    </details>
    <p class="stage-draft-boundary">
      确认只保存当前历史中的草稿，等待单独审批，不会批准或推进阶段。需要修改时，请补充要求后重新生成。
    </p>
    <p v-if="result" class="stage-draft-saved" role="status">
      <CheckCheck :size="17" />已保存，等待审批
    </p>
    <div v-if="error" class="product-detail-error" role="alert">
      {{ error
      }}<button
        v-if="conflict"
        class="product-text-button"
        @click="emit('reload')"
      >
        重新读取历史
      </button>
    </div>
    <footer v-if="result">
      <button
        data-action="review-stage-draft"
        class="product-primary-action"
        @click="emit('review', result.artifact.artifactId)"
      >
        进入草稿审批 <ArrowRight :size="14" />
      </button>
    </footer>
    <footer v-else>
      <span>确认响应丢失时可重试，保存使用同一来源与版本。</span>
      <button
        data-action="accept-stage-draft"
        class="product-primary-action"
        :disabled="saving || conflict || !csrfToken"
        @click="accept"
      >
        {{ saving ? "正在保存…" : "确认保存草稿" }} <ArrowRight :size="14" />
      </button>
    </footer>
  </section>
</template>

<style scoped>
.stage-draft-card {
  min-width: 0;
  margin-top: 20px;
  padding: 24px;
  border: 1px solid var(--product-line);
  border-top: 3px solid var(--product-accent);
  border-radius: 8px;
  background: var(--product-surface);
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.stage-draft-label,
.stage-draft-saved {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--product-accent);
}
.stage-draft-label {
  font-size: 13px;
  font-weight: 600;
}
header > span:last-child,
.stage-draft-boundary,
footer > span {
  color: var(--product-soft-ink);
  font-size: 12px;
  line-height: 1.8;
}
h3 {
  margin: 20px 0 10px;
  font: 600 24px/1.4 var(--product-serif);
  overflow-wrap: anywhere;
}
h4 {
  margin: 22px 0 8px;
  font-size: 14px;
}
ul {
  padding-left: 20px;
}
li,
p,
code {
  line-height: 1.8;
  overflow-wrap: anywhere;
}
code {
  display: block;
  font-size: 12px;
}
details {
  margin-top: 24px;
  border-block: 1px solid var(--product-line);
}
summary {
  padding: 16px 0;
  cursor: pointer;
  font-size: 14px;
}
pre {
  margin: 0 0 18px;
  font-family: inherit;
  font-size: 15px;
  line-height: 1.9;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.stage-draft-boundary,
.stage-draft-saved,
.product-detail-error {
  margin-top: 18px;
}
footer {
  margin-top: 24px;
}
footer > span {
  flex: 1;
  min-width: 140px;
}
@media (max-width: 768px) {
  .stage-draft-card {
    padding: 18px;
  }
  footer {
    align-items: stretch;
    flex-direction: column;
  }
  pre {
    font-size: 16px;
  }
}
</style>
