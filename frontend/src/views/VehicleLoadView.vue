<template>
  <section class="page vl-page" data-testid="vehicle-load-page">
    <header class="page-head">
      <div>
        <h2>车辆装载核对 · 临时车 / 挂斗 / 装载联</h2>
        <p class="page-desc">
          手机端车辆管理入口的工作台版本：登记无载重资料的候选车、核对装备能否上车；
          凭临时装载联实际发放，按当前挂斗剩额拆分 250+50，或开具改装联把原 300 整单改给合格车；
          实称签认保存在本机，两个入口关联同一张原称重联。
        </p>
      </div>
      <div class="page-actions vl-head-actions">
        <RouterLink class="btn" to="/vehicle">返回车辆管理</RouterLink>
        <a class="btn" href="/desk/vehicle.html" data-testid="open-mobile-entry">打开手机端入口</a>
        <button class="btn ghost" type="button" data-testid="export-json-top" @click="exportJson">导出本机核对JSON</button>
        <button class="btn ghost" type="button" data-testid="reset-scenario" @click="resetAll">恢复示例剧本</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card" data-testid="stat-candidates">
        <span class="stat-label">候选车（已核 / 未核）</span>
        <strong class="stat-value">{{ snap.candidateCount }}（{{ snap.readyCandidateCount }} / {{ snap.unratedCandidateCount }}）</strong>
      </article>
      <article class="stat-card" data-testid="stat-pending">
        <span class="stat-label">待装联 / 待装公斤</span>
        <strong class="stat-value">{{ snap.pendingSlipCount }} / {{ snap.pendingKg }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-loaded">
        <span class="stat-label">旧车当前实装</span>
        <strong class="stat-value">{{ snap.oldVehicleLoadedKg }} 公斤</strong>
      </article>
      <article class="stat-card" data-testid="stat-transfers">
        <span class="stat-label">改装联 / 实称签认</span>
        <strong class="stat-value">{{ snap.transferCount }} / {{ snap.signoffCount }}</strong>
      </article>
      <article class="stat-card" data-testid="stat-balance">
        <span class="stat-label">300 件重量守恒</span>
        <strong class="stat-value" :class="snap.balanced ? 'ok-text' : 'error-text'">{{ snap.balanced ? '平衡' : '异常' }}</strong>
      </article>
    </div>

    <p v-if="message" class="vl-message" :class="`vl-message-${message.kind}`" role="status" data-testid="action-message">
      {{ message.text }}
    </p>

    <!-- 原称重联：350 基线对账 -->
    <section class="vl-card" data-testid="original-weighing">
      <h3>原称重联 {{ IDS.originalWeighingCode }} —— 车辆管理与装备调用共同关联</h3>
      <p class="vl-lead">
        已实装基线 <strong data-testid="original-total">{{ originalRecon.totalKg }}</strong> 公斤，
        按实际原件与装车时刻查询；后续拆分件挂在同一联下但不计入该基线。
      </p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>原件编号</th><th>实际物品</th><th>实称(公斤)</th><th>称重时刻</th><th>装车时刻</th><th>装车车辆</th><th>签认</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in originalRecon.items" :key="item.code" :data-testid="`original-item-${item.code}`">
              <td>{{ item.code }}</td>
              <td>{{ item.label }}</td>
              <td>{{ item.weightKg }}</td>
              <td>{{ timeLabel(item.weighedAt) }}</td>
              <td>{{ timeLabel(item.loadedAt) }}</td>
              <td>{{ assetCode(item.loadedVehicleId) }}</td>
              <td>{{ item.signer ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="originalRecon.splitItems.length" class="vl-muted">
        拆分称重件：{{ originalRecon.splitItems.map((i) => `${i.label} ${i.weightKg}kg`).join('；') }}
      </p>
    </section>

    <!-- 1. 候选车登记 -->
    <section class="vl-card" data-testid="candidate-register">
      <h3>① 登记候选车（没有载重资料也能先登记）</h3>
      <form class="vl-form" @submit.prevent="submitRegister">
        <label class="vl-field">
          <span>车牌号 *</span>
          <input v-model="registerForm.plate" data-testid="reg-plate" placeholder="例如：临T-010" autocomplete="off" />
        </label>
        <label class="vl-field">
          <span>车辆类型</span>
          <input v-model="registerForm.vehicleType" data-testid="reg-type" placeholder="例如：临时货运车" autocomplete="off" />
        </label>
        <label class="vl-field">
          <span>核准额定载重(公斤，留空=暂无载重资料)</span>
          <input v-model="registerForm.ratedKg" inputmode="decimal" data-testid="reg-rated" placeholder="留空表示暂无载重资料" />
        </label>
        <label class="vl-check">
          <input v-model="registerForm.ratingApproved" type="checkbox" data-testid="reg-approved" />
          <span>载重资料已核准、资质符合（勾选后才可做发放接收端）</span>
        </label>
        <label class="vl-field">
          <span>司机 / 联系人</span>
          <input v-model="registerForm.driver" data-testid="reg-driver" autocomplete="off" />
        </label>
        <div class="vl-form-actions">
          <button class="btn primary" type="submit" data-testid="register-candidate">登记候选车</button>
        </div>
      </form>

      <ul class="vl-asset-list">
        <li
          v-for="asset in candidates"
          :key="asset.id"
          class="vl-asset"
          :class="{ 'is-ready': isIssuanceReady(asset) }"
          :data-testid="`candidate-card-${asset.code}`"
        >
          <div class="vl-asset-head">
            <strong data-testid="candidate-plate">{{ asset.code }}</strong>
            <span class="vl-badge" :class="isIssuanceReady(asset) ? 'badge-ok' : asset.ratedLoadKg !== null ? 'badge-warn' : 'badge-block'">
              {{ isIssuanceReady(asset) ? '已核载重 · 可做接收端' : asset.ratedLoadKg !== null ? '已申报待核准 · 不发装备' : '暂无载重资料 · 不发任何装备' }}
            </span>
          </div>
          <p class="vl-muted">{{ asset.name }}｜额定：{{ asset.ratedLoadKg === null ? '无资料' : `${asset.ratedLoadKg} 公斤` }}｜资质：{{ asset.qualified ? '符合' : '待核' }}<template v-if="asset.driver">｜司机 {{ asset.driver }}</template></p>
          <p class="vl-muted">{{ asset.qualificationNote }}</p>
          <div v-if="!isIssuanceReady(asset)" class="vl-approve-row">
            <input
              v-model="approveForm[asset.id]"
              inputmode="decimal"
              data-testid="approve-rating-input"
              :placeholder="`录入 ${asset.code} 核准额定公斤，如 1000`"
            />
            <button class="btn" type="button" :data-testid="`approve-rating-${asset.code}`" @click="approveCandidate(asset.id)">
              核对并核准载重
            </button>
          </div>
        </li>
      </ul>
    </section>

    <!-- 2. 上车核对 -->
    <section class="vl-card" data-testid="boarding-check">
      <h3>② 核对装备是否允许上车</h3>
      <form class="vl-form vl-inline-form" @submit.prevent="runBoardingCheck">
        <label class="vl-field">
          <span>车辆 / 挂斗</span>
          <select v-model="boarding.vehicleId" data-testid="boarding-vehicle">
            <option v-for="asset in state.assets" :key="asset.id" :value="asset.id">
              {{ asset.code }}（{{ asset.kind }}{{ asset.ratedLoadKg === null ? '，无额定' : `，额定${asset.ratedLoadKg}kg` }}）
            </option>
          </select>
        </label>
        <label class="vl-field">
          <span>拟装重量(公斤)</span>
          <input v-model="boarding.weightKg" inputmode="decimal" data-testid="boarding-weight" />
        </label>
        <button class="btn primary" type="submit" data-testid="boarding-submit">核对能否上车</button>
      </form>
      <p v-if="boardingResult" class="vl-check-result" :class="boardingResult.allowed ? 'ok-text' : 'error-text'" data-testid="boarding-result">
        {{ boardingResult.message }}
      </p>
    </section>

    <!-- 3. 待装列表 -->
    <section class="vl-card" data-testid="pending-list">
      <h3>③ 待装列表：原因说明 + 已实装重量 + 继续核对</h3>
      <article
        v-for="view in pending"
        :key="view.code"
        class="vl-pending"
        :data-testid="`pending-row-${view.code}`"
        :data-over="String((view.overKg ?? 0) > 0)"
      >
        <header class="vl-pending-head">
          <strong data-testid="pending-slip-code">{{ view.code }}</strong>
          <span class="vl-muted">临时装载联 · 关联原称重联 {{ view.originalWeighingCode }}</span>
          <button class="link" type="button" :data-testid="`select-slip-${view.code}`" @click="selectedSlipCode = view.code">在下方处理本联</button>
        </header>
        <div class="vl-capacity-grid">
          <div><span>现在适用额定</span><strong>{{ view.rating.kg === null ? '暂无资料' : `${view.rating.kg} 公斤` }}</strong><small>{{ view.rating.basis }}</small></div>
          <div><span>已实装重量</span><strong data-testid="pending-loaded">{{ view.loadedKg }} 公斤</strong></div>
          <div><span>当前剩额</span><strong>{{ view.remainingKg === null ? '—' : `${view.remainingKg} 公斤` }}</strong></div>
          <div><span>待装（旧车/他车）</span><strong>{{ view.outstandingKg }}（{{ view.oldOutstandingKg }} / {{ view.otherOutstandingKg }}）</strong></div>
          <div v-if="(view.overKg ?? 0) > 0" class="vl-over"><span>超出当前剩额</span><strong data-testid="pending-over">{{ view.overKg }} 公斤</strong></div>
        </div>
        <ul class="vl-reasons">
          <li
            v-for="reason in view.reasons"
            :key="reason.code"
            :class="`vl-reason vl-reason-${reason.level}`"
            :data-testid="`reason-${reason.code}`"
          >
            {{ reason.text }}
          </li>
        </ul>
        <div class="vl-action-grid">
          <button class="btn" type="button" :data-testid="`preflight-${view.code}`" @click="runPreflight(view.code)">先核实际装载（装备调用再进入）</button>
          <button class="btn primary" type="button" data-testid="split-execute" @click="doSplit(view.code)">库管批准：拆成 250 + 50 已称重件</button>
          <button class="btn primary" type="button" data-testid="transfer-all" @click="doTransferAll(view.code)">同意改装联：原 300 全部交合格车</button>
        </div>
      </article>
      <p v-if="!pending.length" class="empty-state" data-testid="pending-empty">暂无待装装载联</p>
    </section>

    <!-- 4. 选中联：预检 / 发放 / 改车 / 退载 / 恢复 -->
    <section v-if="slip" class="vl-card" data-testid="slip-workbench">
      <h3>④ 装备调用 · 凭临时装载联 {{ slip.code }} 实际发放</h3>
      <div class="vl-preflight" data-testid="preflight-panel">
        <p data-testid="preflight-message">{{ preflight?.message }}</p>
      </div>

      <h4>装载件明细（实称相符才能发放）</h4>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>件号</th><th>说明</th><th>重量</th><th>已实称</th><th>承接车</th><th>状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="piece in slip.pieces" :key="piece.code" :data-testid="`piece-${piece.code}`">
              <td>{{ piece.code }}</td>
              <td>{{ piece.label }}<template v-if="piece.weighItemCode">（称重件 {{ piece.weighItemCode }}）</template></td>
              <td>{{ piece.weightKg }} 公斤</td>
              <td>{{ piece.weighed ? `是 · ${timeLabel(piece.weighedAt)}` : '否（未实称）' }}</td>
              <td>{{ assetCode(piece.targetVehicleId) }}</td>
              <td data-testid="piece-status">{{ piece.status }}<template v-if="piece.transferSlipCode"> / {{ piece.transferSlipCode }}</template></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="vl-action-grid">
        <button class="btn primary" type="button" data-testid="issue-250" @click="issueByWeight(250)">尝试发放 250 到旧车</button>
        <button class="btn primary" type="button" data-testid="issue-50" @click="issueByWeight(50)">尝试发放余 50 到合格车</button>
        <button class="btn" type="button" data-testid="change-50" @click="doChange50">只把余 50 提交改装联改车</button>
        <button class="btn" type="button" data-testid="return-250" @click="doReturn250">冲突处置：退载已装 250</button>
        <button class="btn ghost" type="button" data-testid="reopen-slip" @click="runReopen">断线重开核对（只读不扣量）</button>
      </div>

      <div v-if="recovery" class="vl-recovery" data-testid="recovery-plan">
        <h4>断线重开恢复清单：哪部分还要改车 / 退载</h4>
        <p class="vl-muted" data-testid="recovery-summary">
          待办：改车 {{ recovery.summary.change }} · 退载 {{ recovery.summary.return }} · 发放 {{ recovery.summary.issue }} · 核对 {{ recovery.summary.check }} · 已办结 {{ recovery.summary.done }}
        </p>
        <ul class="vl-recovery-items">
          <li v-for="(item, index) in recovery.items" :key="index" :data-testid="`recovery-item-${item.pieceCode}`">
            <span class="vl-action-tag" :class="`tag-${item.action ?? 'done'}`">{{ item.action ?? '已办结' }}</span>
            <strong>{{ item.label }}</strong>（{{ item.weightKg }} 公斤 → {{ item.targetCode ?? '—' }}）
            <p class="vl-muted">{{ item.reason }}</p>
          </li>
        </ul>
        <ul v-if="recovery.warnings.length" class="vl-warnings" data-testid="recovery-warnings">
          <li v-for="warning in recovery.warnings" :key="warning">⚠ {{ warning }}</li>
        </ul>
      </div>
    </section>

    <!-- 5. 实称签认 -->
    <section class="vl-card" data-testid="signoff-panel">
      <h3>⑤ 车辆管理 · 实称签认（手机本地保存）</h3>
      <form class="vl-form vl-inline-form" @submit.prevent="submitSignoff">
        <label class="vl-field">
          <span>签认人</span>
          <input v-model="signForm.signer" data-testid="signer-input" autocomplete="off" />
        </label>
        <label class="vl-field">
          <span>实称重量(公斤，留空取原联350)</span>
          <input v-model="signForm.weightKg" inputmode="decimal" data-testid="sign-weight-input" />
        </label>
        <label class="vl-field">
          <span>关联件（可选，默认同一张原称重联）</span>
          <select v-model="signForm.pieceCode" data-testid="sign-piece">
            <option value="">整联 / 原称重联</option>
            <option v-for="piece in slip?.pieces ?? []" :key="piece.code" :value="piece.code">
              {{ piece.label }}（{{ piece.weightKg }}kg）
            </option>
          </select>
        </label>
        <button class="btn primary" type="submit" data-testid="submit-signoff">实称签认并保存本机</button>
      </form>
      <ul class="vl-signoff-list">
        <li v-for="signoff in signoffs" :key="signoff.id" :data-testid="`signoff-record-${signoff.code}`">
          <strong>{{ signoff.code }}</strong> · {{ signoff.weightKg }} 公斤 · {{ signoff.signer }} · {{ timeLabel(signoff.signedAt) }}
          · 关联 {{ signoff.weighingCode }} · <span class="vl-local-badge">已存本机{{ signoff.storage }}</span>
        </li>
      </ul>
    </section>

    <!-- 6. 改装联 / 台账 / 对账 -->
    <section class="vl-card" data-testid="ledger-panel">
      <h3>⑥ 改装联记录与发放台账（重复操作幂等，可对账）</h3>
      <p>
        重量守恒：
        <span :class="ledger.balanced ? 'ok-text' : 'error-text'" data-testid="ledger-balance">
          {{ ledger.balanced ? '各件合计恒等于原 300 公斤' : '守恒异常' }}
        </span>
        ；原 350 基线台账重量 <strong data-testid="ledger-original">{{ ledger.originalLoadedKg }}</strong> 公斤。
      </p>

      <div v-if="transfers.length" class="table-scroll">
        <table class="data-table">
          <thead><tr><th>改装联</th><th>原称重联</th><th>临时装载联</th><th>旧车→接收车</th><th>重量</th><th>状态</th><th>时间</th></tr></thead>
          <tbody>
            <tr v-for="transfer in transfers" :key="transfer.code" :data-testid="`transfer-${transfer.code}`">
              <td>{{ transfer.code }}</td>
              <td>{{ transfer.originalWeighingCode }}</td>
              <td>{{ transfer.loadingSlipCode }}</td>
              <td>{{ assetCode(transfer.fromVehicleId) }} → {{ assetCode(transfer.toVehicleId) }}</td>
              <td>{{ transfer.weightKg }} 公斤</td>
              <td>{{ transfer.status }}</td>
              <td>{{ timeLabel(transfer.createdAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4>最近台账事件</h4>
      <ul class="vl-event-list">
        <li v-for="event in recentEvents" :key="event.id" :data-testid="`ledger-event-${event.id}`">
          <span class="vl-event-time">{{ timeLabel(event.at) }}</span>
          <span class="vl-event-type">{{ event.type }}</span>
          <strong>{{ event.weightKg }}kg</strong>
          <span>→ {{ assetCode(event.vehicleId) }}</span>
          <span class="vl-muted">{{ event.note }}</span>
          <small class="vl-idem">幂等键 {{ event.idempotencyKey }}</small>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  SCENARIO_IDS,
  approveCandidateRating,
  attemptIssue,
  checkBoarding,
  listPendingLoads,
  preflightInvocation,
  proposeSplit,
  recoveryPlan,
  reconcileLedger,
  reconcileOriginalWeights,
  registerCandidate,
  reopenSlip,
  returnLoad,
  signWeighing,
  splitPendingLoad,
  submitVehicleChange,
  vehicleLoadSnapshot,
  isIssuanceReady,
  type CheckResult,
  type MutationResult,
  type VehicleLoadState,
} from '@/domain/vehicle-load'
import {
  loadVehicleLoadState,
  resetVehicleLoadState,
  saveVehicleLoadState,
} from '@/data/vehicle-load-store'

const IDS = SCENARIO_IDS

const state = ref<VehicleLoadState>(loadVehicleLoadState())
const operator = ref('何涛')
const message = ref<{ kind: 'ok' | 'info' | 'error'; text: string } | null>(null)
const selectedSlipCode = ref<string>(IDS.loadingSlipCode)

const registerForm = ref({ plate: '', vehicleType: '', ratedKg: '', ratingApproved: false, driver: '' })
const approveForm = ref<Record<string, string>>({})
const boarding = ref({ vehicleId: IDS.qualifiedVehicleId, weightKg: '300' })
const boardingResult = ref<CheckResult | null>(null)
const signForm = ref({ signer: '何涛', weightKg: '350', pieceCode: '' })

const snap = computed(() => vehicleLoadSnapshot(state.value))
const pending = computed(() => listPendingLoads(state.value))
const candidates = computed(() => state.value.assets.filter((asset) => asset.kind === '候选车'))
const slip = computed(
  () =>
    state.value.loadingSlips.find((item) => item.code === selectedSlipCode.value) ??
    state.value.loadingSlips[0],
)
const preflight = computed(() => (slip.value ? preflightInvocation(state.value, slip.value.code) : null))
const recovery = computed(() => (slip.value ? recoveryPlan(state.value, slip.value.code) : null))
const ledger = computed(() => reconcileLedger(state.value))
const originalRecon = computed(() => reconcileOriginalWeights(state.value, IDS.originalWeighingCode))
const signoffs = computed(() => [...state.value.signoffs].reverse())
const transfers = computed(() => [...state.value.transferSlips].reverse())
const recentEvents = computed(() => [...state.value.events].slice(-14).reverse())

function timeLabel(iso?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function assetCode(id?: string): string {
  if (!id) return '—'
  return state.value.assets.find((asset) => asset.id === id || asset.code === id)?.code ?? id
}

function commit<T>(result: MutationResult<T>): boolean {
  if (!result.ok) {
    message.value = { kind: 'error', text: result.message }
    return false
  }
  state.value = result.state
  try {
    saveVehicleLoadState(result.state)
  } catch (error) {
    message.value = {
      kind: 'error',
      text: `业务已处理但本机保存失败：${error instanceof Error ? error.message : '存储不可用'}`,
    }
    return true
  }
  message.value = { kind: result.duplicated ? 'info' : 'ok', text: result.message }
  return true
}

function submitRegister() {
  const result = registerCandidate(state.value, {
    plate: registerForm.value.plate,
    vehicleType: registerForm.value.vehicleType,
    ratedLoadKg: registerForm.value.ratedKg,
    ratingApproved: registerForm.value.ratingApproved,
    qualified: registerForm.value.ratingApproved,
    driver: registerForm.value.driver,
    operator: operator.value,
  })
  if (commit(result)) {
    registerForm.value = { plate: '', vehicleType: '', ratedKg: '', ratingApproved: false, driver: '' }
  }
}

function approveCandidate(assetId: string) {
  const rated = approveForm.value[assetId] ?? ''
  const result = approveCandidateRating(state.value, assetId, {
    ratedLoadKg: rated,
    approver: operator.value,
  })
  if (commit(result)) approveForm.value[assetId] = ''
}

function runBoardingCheck() {
  boardingResult.value = checkBoarding(state.value, {
    vehicleId: boarding.value.vehicleId,
    weightKg: boarding.value.weightKg,
  })
  message.value = {
    kind: boardingResult.value.allowed ? 'ok' : 'error',
    text: boardingResult.value.message,
  }
}

function runPreflight(code: string) {
  selectedSlipCode.value = code
  const result = preflightInvocation(state.value, code)
  message.value = { kind: result.ok ? 'info' : 'error', text: result.message }
}

function runReopen() {
  const view = reopenSlip(state.value, selectedSlipCode.value)
  if (!view) {
    message.value = { kind: 'error', text: '装载联不存在，无法重开核对' }
    return
  }
  const summary = view.recovery.summary
  message.value = {
    kind: 'info',
    text: `已重新打开 ${view.slip.code}（只读核对，未扣减任何重量）：待改车 ${summary.change}、退载 ${summary.return}、发放 ${summary.issue}、核对 ${summary.check}、已办结 ${summary.done}。`,
  }
}

function doSplit(code: string) {
  const proposal = proposeSplit(state.value, code)
  if (!proposal.ok) {
    message.value = { kind: 'error', text: proposal.message }
    return
  }
  selectedSlipCode.value = code
  const result = splitPendingLoad(state.value, {
    slipCode: code,
    operator: operator.value || '库管',
    pieces: proposal.pieces.map((piece) => ({
      weightKg: piece.weightKg,
      targetVehicleId: piece.targetVehicleId,
      signer: '王强（库管）',
    })),
  })
  commit(result)
}

function doTransferAll(code: string) {
  const preflightResult = preflightInvocation(state.value, code)
  const targetId = preflightResult.readyAlternative?.id ?? IDS.qualifiedVehicleId
  selectedSlipCode.value = code
  commit(
    submitVehicleChange(state.value, {
      slipCode: code,
      toVehicleId: targetId,
      weightKg: IDS.pendingKg,
      operator: operator.value,
      reason: '库管同意开具改装联，把原来的 300 公斤全部改给已核准合格车',
    }),
  )
}

function findPieceByWeight(weight: number) {
  return slip.value?.pieces.find((piece) => piece.weightKg === weight)
}

function issueByWeight(weight: number) {
  if (!slip.value) return
  const piece = findPieceByWeight(weight)
  if (!piece) {
    message.value = { kind: 'error', text: `当前联上没有 ${weight} 公斤件；请先执行「拆成 250 + 50 已称重件」` }
    return
  }
  commit(
    attemptIssue(state.value, {
      slipCode: slip.value.code,
      pieceCode: piece.code,
      vehicleId: piece.targetVehicleId ?? slip.value.vehicleId,
      operator: operator.value,
    }),
  )
}

function doChange50() {
  if (!slip.value) return
  const piece50 = slip.value.pieces.find((piece) => piece.weightKg === 50)
  if (!piece50) {
    message.value = { kind: 'error', text: '当前联上没有 50 公斤余件；请先拆分' }
    return
  }
  commit(
    submitVehicleChange(state.value, {
      slipCode: slip.value.code,
      toVehicleId: IDS.qualifiedVehicleId,
      pieceCodes: [piece50.code],
      operator: operator.value,
      reason: '冲突处置：250 已装旧车，仅把剩余 50 开改装联改给合格车',
    }),
  )
}

function doReturn250() {
  if (!slip.value) return
  const piece250 = slip.value.pieces.find((piece) => piece.weightKg === 250)
  if (!piece250) {
    message.value = { kind: 'error', text: '当前联上没有 250 公斤件，无需退载' }
    return
  }
  if (piece250.status !== '已实装') {
    message.value = { kind: 'info', text: `250 件当前状态为「${piece250.status}」，只有已实装的件才需要退载` }
    return
  }
  commit(
    returnLoad(state.value, {
      vehicleId: piece250.targetVehicleId ?? IDS.oldTractorId,
      pieceCode: piece250.code,
      slipCode: slip.value.code,
      weightKg: 250,
      reason: '两边办理冲突，按库管处置先把已装 250 退载回库',
      operator: operator.value,
    }),
  )
}

function submitSignoff() {
  commit(
    signWeighing(state.value, {
      weighingCode: IDS.originalWeighingCode,
      weightKg: signForm.value.weightKg || undefined,
      pieceCode: signForm.value.pieceCode || undefined,
      signer: signForm.value.signer,
      device: 'web-local',
      storage: 'localStorage',
    }),
  )
}

function exportJson() {
  const blob = new Blob([JSON.stringify(state.value, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'vehicle-load-state.json'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
  message.value = { kind: 'ok', text: '已导出本机车辆装载核对数据 JSON（含原称重联、装载联、改装联与台账）' }
}

function resetAll() {
  if (!window.confirm('确定恢复题目示例剧本？本机保存的候选车、签认与办理记录将被重置。')) return
  state.value = resetVehicleLoadState()
  boardingResult.value = null
  selectedSlipCode.value = IDS.loadingSlipCode
  message.value = { kind: 'ok', text: '已恢复示例剧本：旧挂斗900、新挂斗600、350已实装、300待装' }
}
</script>

<style scoped>
.vl-page { --vl-ok: #176b4a; --vl-warn: #9a6200; --vl-block: #a22b28; }
.vl-head-actions { flex-wrap: wrap; }
.vl-message { border-radius: 8px; padding: 10px 14px; margin: 12px 0; font-size: 14px; border: 1px solid; }
.vl-message-ok { background: #e8f5ee; border-color: #9fd3bb; color: #14532d; }
.vl-message-info { background: #eef4fb; border-color: #b9d2ee; color: #1e4a7a; }
.vl-message-error { background: #fdeceb; border-color: #f0b4b0; color: #8a1f1c; }
.vl-card { background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 12px; padding: 18px; margin: 16px 0; }
.vl-card h3 { margin: 0 0 10px; font-size: 18px; }
.vl-card h4 { margin: 16px 0 8px; font-size: 15px; }
.vl-lead { margin: 6px 0 12px; }
.vl-muted { color: var(--muted, #50665e); font-size: 12.5px; margin: 4px 0; }
.ok-text { color: var(--vl-ok); font-weight: 700; }
.error-text { color: var(--vl-block); font-weight: 700; }
.vl-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 14px; align-items: end; margin: 10px 0 14px; }
.vl-inline-form { align-items: end; }
.vl-field { display: grid; gap: 4px; font-size: 12.5px; color: var(--muted, #50665e); font-weight: 600; }
.vl-field input, .vl-field select { font: inherit; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; background: #fff; color: #192e27; width: 100%; }
.vl-check { display: flex; gap: 8px; align-items: center; font-size: 13px; grid-column: 1 / -1; }
.vl-check input { width: auto; min-height: auto; }
.vl-form-actions { grid-column: 1 / -1; }
.vl-asset-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.vl-asset { border: 1px solid var(--border, #cfdbd5); border-radius: 10px; padding: 12px; background: #fafcfb; }
.vl-asset.is-ready { border-color: #9fd3bb; background: #f2faf6; }
.vl-asset-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; flex-wrap: wrap; }
.vl-badge { font-size: 12px; border-radius: 999px; padding: 2px 10px; white-space: nowrap; }
.badge-ok { background: #dcf3e7; color: #14532d; }
.badge-warn { background: #fdf0d9; color: #8a5400; }
.badge-block { background: #fdeceb; color: #8a1f1c; }
.vl-approve-row { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.vl-approve-row input { flex: 1; min-width: 200px; font: inherit; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; }
.vl-check-result { font-size: 13.5px; margin: 8px 0 0; }
.vl-pending { border: 1px solid var(--border, #cfdbd5); border-radius: 10px; padding: 14px; margin: 12px 0; background: #fcfdfc; }
.vl-pending-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.vl-capacity-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 12px 0; }
.vl-capacity-grid > div { background: #eef3f0; border-radius: 8px; padding: 8px 10px; display: grid; gap: 2px; }
.vl-capacity-grid span { font-size: 11.5px; color: var(--muted, #50665e); }
.vl-capacity-grid strong { font-size: 17px; }
.vl-capacity-grid small { font-size: 11px; color: var(--muted, #50665e); }
.vl-over { background: #fdeceb !important; }
.vl-over strong { color: var(--vl-block); }
.vl-reasons { list-style: none; margin: 8px 0; padding: 0; display: grid; gap: 6px; }
.vl-reason { border-radius: 8px; padding: 8px 10px; font-size: 13px; border: 1px solid; }
.vl-reason-block { background: #fdeceb; border-color: #f0b4b0; color: #7a1d1a; }
.vl-reason-warn { background: #fdf6e7; border-color: #ecd29a; color: #7a5200; }
.vl-reason-info { background: #eef4fb; border-color: #b9d2ee; color: #1e4a7a; }
.vl-action-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.vl-action-grid .btn { flex: 1 1 200px; }
.vl-preflight { background: #eef3f0; border-left: 4px solid #175849; border-radius: 8px; padding: 10px 12px; font-size: 13.5px; margin: 10px 0; }
.vl-recovery { margin-top: 14px; border-top: 1px dashed var(--border, #cfdbd5); padding-top: 10px; }
.vl-recovery-items { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.vl-recovery-items li { border: 1px solid var(--border, #cfdbd5); border-radius: 8px; padding: 8px 10px; background: #fafcfb; }
.vl-action-tag { display: inline-block; min-width: 44px; text-align: center; border-radius: 999px; padding: 1px 10px; font-size: 12px; font-weight: 700; margin-right: 8px; }
.tag-改车 { background: #e7eefc; color: #1e4a7a; }
.tag-退载 { background: #fdeceb; color: #8a1f1c; }
.tag-发放 { background: #dcf3e7; color: #14532d; }
.tag-核对 { background: #fdf0d9; color: #8a5400; }
.tag-done { background: #e6ebe8; color: #43584f; }
.vl-warnings { color: #8a1f1c; font-size: 13px; }
.vl-signoff-list, .vl-event-list { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; font-size: 12.5px; }
.vl-signoff-list li, .vl-event-list li { border-bottom: 1px solid #edf1ee; padding: 6px 0; overflow-wrap: anywhere; }
.vl-local-badge { background: #dcf3e7; color: #14532d; border-radius: 6px; padding: 1px 8px; font-size: 11.5px; }
.vl-event-time { color: var(--muted, #50665e); margin-right: 8px; font-variant-numeric: tabular-nums; }
.vl-event-type { display: inline-block; min-width: 64px; font-weight: 700; color: #175849; }
.vl-idem { display: block; color: #8aa098; margin-top: 2px; word-break: break-all; }
@media (max-width: 720px) {
  .vl-card { padding: 14px; }
  .vl-action-grid .btn { flex: 1 1 100%; }
}
</style>
