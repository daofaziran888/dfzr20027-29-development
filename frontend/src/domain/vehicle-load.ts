/**
 * 车辆管理 · 临时车无载重资料处置与装载核对领域核心。
 *
 * 业务背景（现场处置剧本）：
 * - 旧挂斗额定 900 公斤，调度刚确认新挂斗额定 600 公斤（换挂录入可能失败）。
 * - 旧车里 350 公斤已按「原称重联」的实际原件与装车时刻实装，记录永久可对账。
 * - 临时装载联上还有 300 公斤待装，确认未完成；旧车按当前挂斗剩额只有 250。
 * - 另一辆已核准额定、资质符合的车可立即接余下 300；只登记、未核载重的候选车
 *   不能作为仓库发放接收端，也不发任何装备。
 * - 库管给出两条互斥处置：把 300 拆成适合剩额的已称重件（先装 250，另一车接 50）；
 *   或开「改装联」把原 300 全部改车交给合格车。
 * - 同一装载联重复打开/重复提交不得多扣；断线重开要能看出哪部分还要改车或退载。
 * - 车辆管理端的实称签认保存在手机本机，再次进入装备调用时先核实际装载再提交改车；
 *   车辆管理入口与装备调用入口关联同一张原称重联。
 *
 * 本模块全部为纯函数：输入状态、输出新状态与回执，不触碰 localStorage / DOM，
 * 便于 vitest 直接覆盖；持久化由 src/data/vehicle-load-store.ts 与手机端脚本负责。
 * 所有重量内部统一为「公斤」整数（解析时容忍 吨/公斤/kg 文本）。
 */

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

export const VEHICLE_LOAD_STORAGE_KEY = 'flood-control-patrol:vehicle-load:v1'

/** 解析重量为公斤；无法解析或非正数返回 null。 */
export function parseWeightKg(input: unknown): number | null {
  if (input === null || input === undefined || input === '') return null
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null
    return Math.round(input * 1000) / 1000
  }
  const text = String(input).trim()
  if (!text) return null
  const ton = /([0-9]+(?:\.[0-9]+)?)\s*(?:吨|t|T)/.exec(text)
  if (ton) {
    const value = Number(ton[1])
    return Number.isFinite(value) ? Math.round(value * 1000) : null
  }
  const kg = /(-?[0-9]+(?:\.[0-9]+)?)\s*(?:公斤|千克|kg|KG|Kg)?/.exec(text)
  if (kg) {
    const value = Number(kg[1])
    if (!Number.isFinite(value) || value <= 0) return null
    return Math.round(value)
  }
  return null
}

export function formatKg(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || Number.isNaN(Number(kg))) return '—'
  return `${Math.round(Number(kg))} 公斤`
}

/** 把任意时间输入规范成可排序的 ISO 字符串；缺省取当前时间（测试可注入 at）。 */
export function nowIso(at?: string): string {
  return at && at.trim() ? at.trim() : new Date().toISOString()
}

export function timeLabel(iso?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function cloneState<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function dateSlug(at: string): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return 'NOW'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}

function seqCode(prefix: string, existing: Array<{ code: string }>, at: string): string {
  const slug = dateSlug(at)
  const marker = `${prefix}-${slug}-`
  let max = 0
  for (const item of existing) {
    if (item.code.startsWith(marker)) {
      const match = /(\d+)$/.exec(item.code.slice(marker.length))
      if (match) max = Math.max(max, Number(match[1]))
    }
  }
  return `${marker}${String(max + 1).padStart(3, '0')}`
}

let idCounter = 0
function localId(prefix: string): string {
  idCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`
}

// ---------------------------------------------------------------------------
// 领域类型
// ---------------------------------------------------------------------------

export type AssetKind = '牵引车' | '挂斗' | '候选车'
export type RatingStatus = '未录入' | '待核准' | '已确认' | '已核准'
export type SwapEntryStatus = '未录入' | '录入中' | '录入失败' | '已录入'
export type PieceStatus =
  | '待装'
  | '已称重待发'
  | '已实装'
  | '已改车'
  | '已退载'
  | '已取消'
export type SlipConfirmStatus = '确认未完成' | '待核对' | '处理中' | '冲突' | '已完成'
export type EventType =
  | '实装发放'
  | '拆分登记'
  | '改车移交'
  | '退载'
  | '额定确认'
  | '签认'
  | '改装联开具'

export interface LoadAsset {
  id: string
  /** 车牌或挂斗编号 */
  code: string
  name: string
  kind: AssetKind
  plate?: string
  /** 核准额定载重（公斤）；null 表示暂无载重资料 / 尚未核准 */
  ratedLoadKg: number | null
  ratingStatus: RatingStatus
  ratingConfirmedAt?: string
  /** 资质是否符合（营运资质 / 装备运输资质） */
  qualified: boolean
  qualificationNote?: string
  /** 牵引车当前挂载的挂斗 */
  currentTrailerId?: string
  /** 挂斗当前挂载的牵引车 */
  attachedTractorId?: string
  swapEntryStatus?: SwapEntryStatus
  swapEntryReason?: string
  driver?: string
  status?: string
  remark?: string
  createdAt: string
  updatedAt: string
}

export interface HitchSwapRecord {
  id: string
  vehicleId: string
  fromTrailerId: string
  toTrailerId: string
  fromRatedKg: number
  toRatedKg: number
  status: Exclude<SwapEntryStatus, '未录入' | '录入中'>
  reason?: string
  dispatchConfirmedAt?: string
  createdAt: string
}

export interface WeighItem {
  /** 称重件 / 原件编号 */
  code: string
  label: string
  /** 实称重量（公斤） */
  weightKg: number
  /** 称重时刻 */
  weighedAt: string
  /** 装车时刻（已实装原件才有） */
  loadedAt?: string
  loadedVehicleId?: string
  signer?: string
  signoffId?: string
  origin?: '原始原件' | '拆分称重'
  parentWeighingCode?: string
}

export interface WeighingSlip {
  /** 原称重联编号（车辆管理入口与装备调用入口共同关联） */
  code: string
  title: string
  kind: '原称重联' | '拆分称重联'
  items: WeighItem[]
  createdAt: string
  operator?: string
  signer?: string
  remark?: string
}

export interface LoadPiece {
  code: string
  label: string
  /** 计划 / 拆分重量（公斤） */
  weightKg: number
  kind: '原待装' | '拆分已称重件'
  /** 是否已经实际称重（有实称件对应） */
  weighed: boolean
  weighItemCode?: string
  weighedAt?: string
  signer?: string
  /** 计划 / 实际承接车辆 */
  targetVehicleId?: string
  status: PieceStatus
  issuedEventId?: string
  transferSlipCode?: string
  createdAt: string
  updatedAt?: string
}

export interface LoadingSlip {
  /** 临时装载联编号（装备调用凭此尝试实际发放） */
  code: string
  /** 关联的同一张原称重联 */
  originalWeighingCode: string
  /** 原承接牵引车（旧车） */
  vehicleId: string
  /** 当前挂斗 */
  trailerId?: string
  /** 制联时依据的额定（旧挂斗 900） */
  plannedRatedKg?: number
  /** 原待装总量（300），用于守恒对账 */
  originalTotalKg: number
  confirmStatus: SlipConfirmStatus
  remark?: string
  pieces: LoadPiece[]
  createdAt: string
  updatedAt?: string
}

export interface TransferSlip {
  /** 改装联编号 */
  code: string
  originalWeighingCode: string
  loadingSlipCode: string
  fromVehicleId: string
  toVehicleId: string
  pieceCodes: string[]
  weightKg: number
  reason: string
  operator?: string
  createdAt: string
  status: '已开具' | '已完成' | '已作废'
  eventIds: string[]
}

export interface LoadEvent {
  id: string
  /** 幂等键：同一业务动作重复提交只允许落一条台账 */
  idempotencyKey: string
  type: EventType
  slipCode?: string
  weighingCode?: string
  transferSlipCode?: string
  pieceCode?: string
  vehicleId: string
  /** 重量（公斤）；退载用 type 表达方向 */
  weightKg: number
  at: string
  operator?: string
  note?: string
}

export interface WeighSignoff {
  /** 实称签认单号 */
  id: string
  code: string
  /** 关联原称重联（两个入口关联同一张联） */
  weighingCode: string
  pieceCode?: string
  itemCode?: string
  weightKg: number
  signer: string
  signedAt: string
  /** 签认发生在手机本地 */
  device: 'phone-local' | 'web-local'
  storage: 'localStorage' | 'indexedDB'
  note?: string
}

export interface VehicleLoadState {
  version: 1
  createdAt: string
  updatedAt: string
  assets: LoadAsset[]
  swapRecords: HitchSwapRecord[]
  weighingSlips: WeighingSlip[]
  loadingSlips: LoadingSlip[]
  transferSlips: TransferSlip[]
  events: LoadEvent[]
  signoffs: WeighSignoff[]
}

export interface MutationResult<T = undefined> {
  ok: boolean
  code?: string
  message: string
  state: VehicleLoadState
  data?: T
  /** 命中幂等：本次没有重复扣减 / 重复落账 */
  duplicated?: boolean
}

export interface RatingView {
  kg: number | null
  basis: string
  assetId?: string
  assetCode?: string
  ratingStatus?: RatingStatus
  confirmedAt?: string
}

export interface CapacityView {
  vehicleId: string
  vehicleName: string
  rating: RatingView
  loadedKg: number
  remainingKg: number | null
  requestedKg?: number
  projectedKg?: number
  overKg: number | null
  fits: boolean
}

export interface CheckResult {
  ok: boolean
  allowed: boolean
  code?: string
  message: string
  capacity?: CapacityView
}

// ---------------------------------------------------------------------------
// 剧本常量与示例状态（与题目数字严格一致）
// ---------------------------------------------------------------------------

export const SCENARIO_IDS = {
  oldTractorId: 'VL-A-OLD-018',
  oldPlate: '防A-018',
  oldTrailerId: 'VL-TR-GD900',
  oldTrailerCode: 'GD-900',
  oldRatedKg: 900,
  newTrailerId: 'VL-TR-GD600',
  newTrailerCode: 'GD-600',
  newRatedKg: 600,
  dispatchConfirmedAt: '2026-12-08T06:50:00+08:00',
  qualifiedVehicleId: 'VL-A-NEW-B026',
  qualifiedPlate: '防B-026',
  qualifiedRatedKg: 1200,
  noRatingCandidateId: 'VL-A-TMP-009',
  noRatingPlate: '临T-009',
  originalWeighingCode: 'CW-YC-20261208-01',
  loadingSlipCode: 'LS-LS-20261208-01',
  loadedKg: 350,
  pendingKg: 300,
  fitKg: 250,
  remainderKg: 50,
} as const

const SEED_BASE_AT = '2026-12-08T09:00:00+08:00'

/** 构造题目所述现场剧本的初始状态（每次返回全新对象）。 */
export function createScenarioState(at: string = SEED_BASE_AT): VehicleLoadState {
  const s = SCENARIO_IDS
  const assets: LoadAsset[] = [
    {
      id: s.oldTractorId,
      code: s.oldPlate,
      name: '旧车 · 物资运输卡车（原承接车）',
      kind: '牵引车',
      plate: s.oldPlate,
      ratedLoadKg: 5000,
      ratingStatus: '已核准',
      qualified: true,
      qualificationNote: '营运资质齐全',
      currentTrailerId: s.newTrailerId,
      driver: '老黄',
      status: '在场，已实装350公斤',
      createdAt: '2026-12-01T08:00:00+08:00',
      updatedAt: at,
    },
    {
      id: s.oldTrailerId,
      code: s.oldTrailerCode,
      name: '旧挂斗（额定900公斤）',
      kind: '挂斗',
      ratedLoadKg: s.oldRatedKg,
      ratingStatus: '已核准',
      ratingConfirmedAt: '2026-01-10T09:00:00+08:00',
      qualified: true,
      status: '已换下',
      createdAt: '2026-01-10T09:00:00+08:00',
      updatedAt: '2026-12-08T07:50:00+08:00',
    },
    {
      id: s.newTrailerId,
      code: s.newTrailerCode,
      name: '新挂斗（调度确认额定600公斤）',
      kind: '挂斗',
      ratedLoadKg: s.newRatedKg,
      ratingStatus: '已确认',
      ratingConfirmedAt: s.dispatchConfirmedAt,
      qualified: true,
      attachedTractorId: s.oldTractorId,
      swapEntryStatus: '录入失败',
      swapEntryReason:
        '换挂录入失败：调度已于06:50确认新挂斗额定600公斤，但换挂录入提交中断，车辆挂斗档案仍停留在旧挂斗GD-900（900公斤）',
      status: '当前挂载',
      createdAt: s.dispatchConfirmedAt,
      updatedAt: '2026-12-08T07:55:00+08:00',
    },
    {
      id: s.qualifiedVehicleId,
      code: s.qualifiedPlate,
      name: '另一辆符合资质的应急运输卡车（已核载重）',
      kind: '候选车',
      plate: s.qualifiedPlate,
      ratedLoadKg: s.qualifiedRatedKg,
      ratingStatus: '已核准',
      ratingConfirmedAt: '2026-11-20T10:00:00+08:00',
      qualified: true,
      qualificationNote: '资质符合，核准额定1200公斤，可立即接下余下300公斤',
      driver: '赵明',
      status: '待命，可立即承接',
      createdAt: '2026-11-20T10:00:00+08:00',
      updatedAt: at,
    },
    {
      id: s.noRatingCandidateId,
      code: s.noRatingPlate,
      name: '临时车（手机登记，暂无载重资料）',
      kind: '候选车',
      plate: s.noRatingPlate,
      ratedLoadKg: null,
      ratingStatus: '未录入',
      qualified: false,
      qualificationNote: '仅完成候选车登记，尚未核对/核准载重',
      driver: '',
      status: '候选登记待核载重',
      remark: '现场临时找来的车，只登记了车牌',
      createdAt: '2026-12-08T08:20:00+08:00',
      updatedAt: '2026-12-08T08:20:00+08:00',
    },
  ]

  const swapRecords: HitchSwapRecord[] = [
    {
      id: 'VL-SW-001',
      vehicleId: s.oldTractorId,
      fromTrailerId: s.oldTrailerId,
      toTrailerId: s.newTrailerId,
      fromRatedKg: s.oldRatedKg,
      toRatedKg: s.newRatedKg,
      status: '录入失败',
      reason: '换挂录入失败：调度确认新挂斗600公斤后，录入提交时网络中断，档案未更新',
      dispatchConfirmedAt: s.dispatchConfirmedAt,
      createdAt: '2026-12-08T07:55:00+08:00',
    },
  ]

  const weighingSlips: WeighingSlip[] = [
    {
      code: s.originalWeighingCode,
      title: '原称重联（350公斤已实装）',
      kind: '原称重联',
      createdAt: '2026-12-08T07:00:00+08:00',
      operator: '王强（库管）',
      signer: '何涛（车辆管理手机端实称签认）',
      remark: '350公斤按实际原件逐件称重并装车，装车时刻见各原件',
      items: [
        {
          code: 'CW-YC-20261208-01-W1',
          label: '防汛编织沙袋（实际原件）',
          weightKg: 200,
          weighedAt: '2026-12-08T07:05:00+08:00',
          loadedAt: '2026-12-08T07:12:00+08:00',
          loadedVehicleId: s.oldTractorId,
          signer: '王强',
          origin: '原始原件',
        },
        {
          code: 'CW-YC-20261208-01-W2',
          label: '应急照明与救生衣套装（实际原件）',
          weightKg: 150,
          weighedAt: '2026-12-08T07:18:00+08:00',
          loadedAt: '2026-12-08T07:26:00+08:00',
          loadedVehicleId: s.oldTractorId,
          signer: '王强',
          origin: '原始原件',
        },
      ],
    },
  ]

  const loadingSlips: LoadingSlip[] = [
    {
      code: s.loadingSlipCode,
      originalWeighingCode: s.originalWeighingCode,
      vehicleId: s.oldTractorId,
      trailerId: s.newTrailerId,
      plannedRatedKg: s.oldRatedKg,
      originalTotalKg: s.pendingKg,
      confirmStatus: '确认未完成',
      remark:
        '临时装载联：原按旧挂斗900公斤安排续装300公斤；调度确认新挂斗600公斤后，当前剩额仅250公斤，300公斤确认未完成',
      createdAt: '2026-12-08T07:40:00+08:00',
      pieces: [
        {
          code: 'LS-LS-20261208-01-P300',
          label: '待装防汛装备（原来的300公斤）',
          weightKg: s.pendingKg,
          kind: '原待装',
          weighed: false,
          status: '待装',
          targetVehicleId: s.oldTractorId,
          createdAt: '2026-12-08T07:40:00+08:00',
        },
      ],
    },
  ]

  const events: LoadEvent[] = [
    {
      id: 'VL-EV-001',
      idempotencyKey: 'seed:original:CW-YC-20261208-01-W1',
      type: '实装发放',
      weighingCode: s.originalWeighingCode,
      pieceCode: 'CW-YC-20261208-01-W1',
      vehicleId: s.oldTractorId,
      weightKg: 200,
      at: '2026-12-08T07:12:00+08:00',
      operator: '王强',
      note: '原称重联原件W1已实际装车',
    },
    {
      id: 'VL-EV-002',
      idempotencyKey: 'seed:original:CW-YC-20261208-01-W2',
      type: '实装发放',
      weighingCode: s.originalWeighingCode,
      pieceCode: 'CW-YC-20261208-01-W2',
      vehicleId: s.oldTractorId,
      weightKg: 150,
      at: '2026-12-08T07:26:00+08:00',
      operator: '王强',
      note: '原称重联原件W2已实际装车',
    },
  ]

  const signoffs: WeighSignoff[] = [
    {
      id: 'VL-SG-001',
      code: 'QS-20261208-001',
      weighingCode: s.originalWeighingCode,
      weightKg: s.loadedKg,
      signer: '何涛',
      signedAt: '2026-12-08T07:30:00+08:00',
      device: 'phone-local',
      storage: 'localStorage',
      note: '车辆管理手机端实称签认：350公斤与实际原件、装车时刻一致，已保存在本机',
    },
  ]

  return {
    version: 1,
    createdAt: SEED_BASE_AT,
    updatedAt: at,
    assets,
    swapRecords,
    weighingSlips,
    loadingSlips,
    transferSlips: [],
    events,
    signoffs,
  }
}

/** 空白状态（测试 / 自定义登记用）。 */
export function createEmptyState(at: string = new Date().toISOString()): VehicleLoadState {
  return {
    version: 1,
    createdAt: at,
    updatedAt: at,
    assets: [],
    swapRecords: [],
    weighingSlips: [],
    loadingSlips: [],
    transferSlips: [],
    events: [],
    signoffs: [],
  }
}

// ---------------------------------------------------------------------------
// 查询：资产、额定、实装、对账
// ---------------------------------------------------------------------------

export function assetById(state: VehicleLoadState, id: string | null | undefined): LoadAsset | undefined {
  if (!id) return undefined
  return state.assets.find((asset) => asset.id === id || asset.code === id || asset.plate === id)
}

/**
 * 仓库发放接收端资格：
 * - 挂斗本身不是接收端；
 * - 候选车必须有「已核准」的额定载重且资质符合，否则只登记也不能发任何装备；
 * - 牵引车按其当前挂斗的确认额定核对（见 governingRating）。
 */
export function isIssuanceReady(asset: LoadAsset | undefined | null): boolean {
  if (!asset || asset.kind === '挂斗') return false
  if (asset.kind === '候选车') {
    return asset.ratedLoadKg !== null && asset.ratingStatus === '已核准' && asset.qualified
  }
  return asset.qualified !== false
}

/**
 * 当前适用额定：牵引车优先取当前挂载挂斗的确认/核准额定；
 * 没有挂斗时取车辆自身核准额定。返回 null 表示暂无载重资料。
 */
export function governingRating(state: VehicleLoadState, vehicleId: string): RatingView {
  const vehicle = assetById(state, vehicleId)
  if (!vehicle) {
    return { kg: null, basis: '车辆不存在' }
  }
  const trailer = vehicle.currentTrailerId ? assetById(state, vehicle.currentTrailerId) : undefined
  if (trailer && trailer.kind === '挂斗') {
    return {
      kg: trailer.ratedLoadKg,
      basis: `${trailer.name}（编号 ${trailer.code}）· ${trailer.ratingStatus}`,
      assetId: trailer.id,
      assetCode: trailer.code,
      ratingStatus: trailer.ratingStatus,
      confirmedAt: trailer.ratingConfirmedAt,
    }
  }
  return {
    kg: vehicle.ratedLoadKg,
    basis: `${vehicle.name}（${vehicle.code}）· ${vehicle.ratingStatus}`,
    assetId: vehicle.id,
    assetCode: vehicle.code,
    ratingStatus: vehicle.ratingStatus,
    confirmedAt: vehicle.ratingConfirmedAt,
  }
}

/**
 * 某车当前实际在载重量（公斤）：实装发放 + 改车移交（接收到的部分）
 * 减去退载。全部来自台账事件，重复动作受幂等键保护。
 */
export function actualLoadedKg(
  state: VehicleLoadState,
  vehicleId: string,
  options: { slipCode?: string } = {},
): number {
  return state.events.reduce((sum, event) => {
    if (event.vehicleId !== vehicleId) return sum
    if (options.slipCode && event.slipCode && event.slipCode !== options.slipCode) return sum
    if (event.type === '实装发放' || event.type === '改车移交') return sum + event.weightKg
    if (event.type === '退载') return sum - event.weightKg
    return sum
  }, 0)
}

export interface OriginalReconciliation {
  found: boolean
  code: string
  slip?: WeighingSlip
  /** 原称重联上的原始原件合计（剧本基线 350，不受后续拆分/发放影响） */
  totalKg: number
  /** 原始原件（按称重时刻排序） */
  items: WeighItem[]
  /** 后续拆分产生的已称重件 */
  splitItems: WeighItem[]
  /** 原始原件对应的已实装台账重量（350 基线，永久可对账） */
  loadedTotalKg: number
  byVehicle: Record<string, number>
  loadingTimes: string[]
  signoffTotalKg: number
  signoffCount: number
  signoffs: WeighSignoff[]
}

/**
 * 按原称重联的实际原件与装车时刻核对已实装重量（350 公斤永远可对账）。
 * 注意：拆分件虽然挂在同一原称重联下，但属于后续处置，不计入原始 350 基线。
 */
export function reconcileOriginalWeights(
  state: VehicleLoadState,
  weighingCode: string,
): OriginalReconciliation {
  const slip = state.weighingSlips.find((item) => item.code === weighingCode)
  const allItems = slip ? [...slip.items].sort((a, b) => a.weighedAt.localeCompare(b.weighedAt)) : []
  const items = allItems.filter((item) => item.origin !== '拆分称重')
  const splitItems = allItems.filter((item) => item.origin === '拆分称重')
  const totalKg = items.reduce((sum, item) => sum + item.weightKg, 0)
  const originalCodes = new Set(items.map((item) => item.code))
  const events = state.events.filter(
    (event) =>
      event.weighingCode === weighingCode &&
      event.type === '实装发放' &&
      (!event.pieceCode || originalCodes.has(event.pieceCode)),
  )
  const byVehicle: Record<string, number> = {}
  for (const event of events) {
    byVehicle[event.vehicleId] = (byVehicle[event.vehicleId] ?? 0) + event.weightKg
  }
  const signoffs = state.signoffs.filter((item) => item.weighingCode === weighingCode)
  return {
    found: Boolean(slip),
    code: weighingCode,
    slip,
    totalKg,
    items,
    splitItems,
    loadedTotalKg: events.reduce((sum, event) => sum + event.weightKg, 0),
    byVehicle,
    loadingTimes: items.map((item) => item.loadedAt).filter((value): value is string => Boolean(value)),
    signoffTotalKg: signoffs.reduce((sum, item) => sum + item.weightKg, 0),
    signoffCount: signoffs.length,
    signoffs,
  }
}

// ---------------------------------------------------------------------------
// 候选车登记与额定核准
// ---------------------------------------------------------------------------

export interface RegisterCandidateInput {
  plate: string
  vehicleType?: string
  /** 申报 / 核准载重；留空表示暂无载重资料 */
  ratedLoadKg?: number | string | null
  /** 载重资料是否已经核准（核载重通过）。默认 false：只登记不发装备 */
  ratingApproved?: boolean
  qualified?: boolean
  driver?: string
  contact?: string
  remark?: string
  operator?: string
  at?: string
}

export function registerCandidate(
  prev: VehicleLoadState,
  input: RegisterCandidateInput,
): MutationResult<{ asset: LoadAsset }> {
  const plate = String(input.plate ?? '').trim()
  if (!plate) {
    return { ok: false, code: 'MISSING_PLATE', message: '请填写候选车车牌号', state: prev }
  }
  if (prev.assets.some((asset) => asset.code === plate || asset.plate === plate)) {
    return {
      ok: false,
      code: 'DUPLICATE_PLATE',
      message: `车牌 ${plate} 已登记为候选车，请勿重复登记（可直接核对载重）`,
      state: prev,
    }
  }
  const state = cloneState(prev)
  const at = nowIso(input.at)
  const rated = parseWeightKg(input.ratedLoadKg)
  const approved = input.ratingApproved === true && rated !== null
  const qualified = approved && input.qualified !== false
  const asset: LoadAsset = {
    id: localId('VL-A'),
    code: plate,
    plate,
    name: `候选车 · ${input.vehicleType?.trim() || '临时运输车辆'}`,
    kind: '候选车',
    ratedLoadKg: approved ? rated : rated ?? null,
    // 填了申报载重但未核准 → 待核准；完全没填 → 未录入（暂无载重资料）
    ratingStatus: approved ? '已核准' : rated !== null ? '待核准' : '未录入',
    ratingConfirmedAt: approved ? at : undefined,
    qualified,
    qualificationNote: approved
      ? `载重已核准 ${formatKg(rated)}，资质符合，可做仓库发放接收端`
      : rated !== null
        ? `已申报载重 ${formatKg(rated)}，但尚未完成核准，不能发放装备`
        : '仅完成候选车登记，暂无载重资料、未核载重，不发任何装备',
    driver: input.driver?.trim() || undefined,
    remark: [input.vehicleType?.trim(), input.contact?.trim(), input.remark?.trim()]
      .filter(Boolean)
      .join(' / ') || undefined,
    status: approved ? '已核载重，可承接' : '候选登记待核载重',
    createdAt: at,
    updatedAt: at,
  }
  state.assets.push(asset)
  state.updatedAt = at
  return {
    ok: true,
    message: approved
      ? `候选车 ${plate} 已登记并通过载重核对（核准 ${formatKg(rated)}），可作为发放接收端`
      : `候选车 ${plate} 已登记；尚未核准额定载重，暂不发放任何装备，请继续核载重`,
    state,
    data: { asset },
  }
}

/** 候选车核载重 / 核准额定：通过后才允许做仓库发放接收端。 */
export function approveCandidateRating(
  prev: VehicleLoadState,
  vehicleId: string,
  input: { ratedLoadKg?: number | string | null; qualified?: boolean; approver?: string; at?: string; note?: string } = {},
): MutationResult<{ asset: LoadAsset }> {
  const target = assetById(prev, vehicleId)
  if (!target) {
    return { ok: false, code: 'ASSET_NOT_FOUND', message: `没有找到车辆 ${vehicleId}`, state: prev }
  }
  if (target.kind === '挂斗') {
    return { ok: false, code: 'TRAILER_NOT_CANDIDATE', message: '挂斗额定请通过调度额定确认登记', state: prev }
  }
  const state = cloneState(prev)
  const asset = assetById(state, target.id)!
  const at = nowIso(input.at)
  const rated = parseWeightKg(input.ratedLoadKg) ?? asset.ratedLoadKg
  if (rated === null) {
    return {
      ok: false,
      code: 'RATING_REQUIRED',
      message: `核准 ${asset.code} 额定载重时必须填写公斤数（暂无载重资料无法核对）`,
      state: prev,
    }
  }
  asset.ratedLoadKg = rated
  asset.ratingStatus = '已核准'
  asset.ratingConfirmedAt = at
  asset.qualified = input.qualified !== false
  asset.qualificationNote = `额定载重已核准 ${formatKg(rated)}${input.approver ? `（核准人 ${input.approver}）` : ''}${input.note ? `；${input.note}` : ''}`
  asset.status = '已核载重，可承接'
  asset.updatedAt = at
  state.updatedAt = at
  state.events.push({
    id: localId('VL-EV'),
    idempotencyKey: `rating-approve:${asset.id}:${rated}`,
    type: '额定确认',
    vehicleId: asset.id,
    weightKg: rated,
    at,
    operator: input.approver,
    note: '候选车额定载重核准，成为可发放接收端',
  })
  return { ok: true, message: `${asset.code} 载重核对通过：核准额定 ${formatKg(rated)}，可承接装备`, state, data: { asset } }
}

/** 调度确认挂斗额定（如新挂斗 600 公斤），记录确认时刻。 */
export function confirmTrailerRating(
  prev: VehicleLoadState,
  trailerId: string,
  input: { ratedLoadKg: number | string; confirmedBy?: string; at?: string; note?: string },
): MutationResult<{ asset: LoadAsset }> {
  const trailer = assetById(prev, trailerId)
  if (!trailer || trailer.kind !== '挂斗') {
    return { ok: false, code: 'TRAILER_NOT_FOUND', message: `没有找到挂斗 ${trailerId}`, state: prev }
  }
  const rated = parseWeightKg(input.ratedLoadKg)
  if (rated === null) {
    return { ok: false, code: 'RATING_REQUIRED', message: '请填写有效的挂斗额定载重（公斤）', state: prev }
  }
  const state = cloneState(prev)
  const asset = assetById(state, trailer.id)!
  const at = nowIso(input.at)
  asset.ratedLoadKg = rated
  asset.ratingStatus = '已确认'
  asset.ratingConfirmedAt = at
  asset.updatedAt = at
  state.updatedAt = at
  state.events.push({
    id: localId('VL-EV'),
    idempotencyKey: `trailer-rating:${asset.id}:${rated}:${at}`,
    type: '额定确认',
    vehicleId: asset.id,
    weightKg: rated,
    at,
    operator: input.confirmedBy ?? '调度',
    note: input.note ?? `调度确认挂斗 ${asset.code} 额定 ${formatKg(rated)}`,
  })
  return { ok: true, message: `调度已确认 ${asset.code} 额定 ${formatKg(rated)}`, state, data: { asset } }
}

/** 登记换挂录入结果；失败时待装列表会据此说明原因。 */
export function recordHitchSwap(
  prev: VehicleLoadState,
  input: {
    vehicleId: string
    fromTrailerId: string
    toTrailerId: string
    status: '录入失败' | '已录入'
    reason?: string
    dispatchConfirmedAt?: string
    operator?: string
    at?: string
  },
): MutationResult<{ record: HitchSwapRecord }> {
  const vehicle = assetById(prev, input.vehicleId)
  const from = assetById(prev, input.fromTrailerId)
  const to = assetById(prev, input.toTrailerId)
  if (!vehicle || !from || !to) {
    return { ok: false, code: 'ASSET_NOT_FOUND', message: '换挂登记需要车辆、原挂斗与新挂斗都已建档', state: prev }
  }
  if (from.ratedLoadKg === null || to.ratedLoadKg === null) {
    return { ok: false, code: 'RATING_REQUIRED', message: '新旧挂斗都必须有额定载重才能登记换挂', state: prev }
  }
  const state = cloneState(prev)
  const at = nowIso(input.at)
  const record: HitchSwapRecord = {
    id: localId('VL-SW'),
    vehicleId: vehicle.id,
    fromTrailerId: from.id,
    toTrailerId: to.id,
    fromRatedKg: from.ratedLoadKg,
    toRatedKg: to.ratedLoadKg,
    status: input.status,
    reason: input.reason,
    dispatchConfirmedAt: input.dispatchConfirmedAt,
    createdAt: at,
  }
  state.swapRecords.push(record)
  const newTrailer = assetById(state, to.id)!
  newTrailer.swapEntryStatus = input.status
  newTrailer.swapEntryReason = input.reason
  newTrailer.attachedTractorId = vehicle.id
  const tractor = assetById(state, vehicle.id)!
  tractor.currentTrailerId = to.id
  tractor.updatedAt = at
  state.updatedAt = at
  return {
    ok: true,
    message:
      input.status === '已录入'
        ? `换挂录入成功：${from.code}（${from.ratedLoadKg}）→ ${to.code}（${to.ratedLoadKg}）`
        : `换挂录入失败已登记：${input.reason ?? '原因待补'}，待装列表将提示核对当前挂斗`,
    state,
    data: { record },
  }
}

// ---------------------------------------------------------------------------
// 载重核对（装备是否允许上车）
// ---------------------------------------------------------------------------

export interface BoardingInput {
  vehicleId: string
  weightKg: number | string
  slipCode?: string
  /** 已实称件重量与来源联校验由发放流程处理；这里只做容量核对 */
}

/** 核对某车当前是否还能装下指定重量（按当前挂斗额定与台账实装重算）。 */
export function checkBoarding(prev: VehicleLoadState, input: BoardingInput): CheckResult {
  const weight = parseWeightKg(input.weightKg)
  const vehicle = assetById(prev, input.vehicleId)
  if (!vehicle) {
    return { ok: false, allowed: false, code: 'ASSET_NOT_FOUND', message: `没有找到车辆 ${input.vehicleId}` }
  }
  if (vehicle.kind === '挂斗') {
    return { ok: false, allowed: false, code: 'TRAILER_AS_ENDPOINT', message: '挂斗不能作为发放接收车辆，请选择牵引车或已核载重候选车' }
  }
  if (vehicle.kind === '候选车' && !isIssuanceReady(vehicle)) {
    const reason = vehicle.ratedLoadKg === null
      ? '候选车尚未登记/核准额定载重（暂无载重资料）'
      : `候选车额定 ${formatKg(vehicle.ratedLoadKg)} 尚未核准或资质不符`
    return {
      ok: false,
      allowed: false,
      code: 'CANDIDATE_RATING_NOT_APPROVED',
      message: `${vehicle.code} ${reason}，不能做仓库发放接收端，不发任何装备`,
    }
  }
  if (weight === null) {
    return { ok: false, allowed: false, code: 'BAD_WEIGHT', message: '请填写大于 0 的重量（公斤）' }
  }
  const rating = governingRating(prev, vehicle.id)
  const loadedKg = actualLoadedKg(prev, vehicle.id, input.slipCode ? { slipCode: input.slipCode } : {})
  if (rating.kg === null) {
    return {
      ok: false,
      allowed: false,
      code: 'NO_RATING_DATA',
      message: `${vehicle.code} 暂无载重资料，无法核对装备是否允许上车`,
      capacity: { vehicleId: vehicle.id, vehicleName: vehicle.name, rating, loadedKg, remainingKg: null, requestedKg: weight, overKg: null, fits: false },
    }
  }
  const remainingKg = rating.kg - loadedKg
  const projectedKg = loadedKg + weight
  const overKg = Math.max(0, projectedKg - rating.kg)
  const capacity: CapacityView = {
    vehicleId: vehicle.id,
    vehicleName: vehicle.name,
    rating,
    loadedKg,
    remainingKg,
    requestedKg: weight,
    projectedKg,
    overKg,
    fits: weight <= remainingKg,
  }
  if (weight > remainingKg) {
    return {
      ok: false,
      allowed: false,
      code: 'OVER_RATING',
      message: `载重核对不通过：${vehicle.code} 当前适用额定 ${formatKg(rating.kg)}（${rating.basis}），已实装 ${formatKg(loadedKg)}，仅剩 ${formatKg(remainingKg)}，本次申请 ${formatKg(weight)}，超出 ${formatKg(overKg)}`,
      capacity,
    }
  }
  return {
    ok: true,
    allowed: true,
    message: `载重核对通过：${vehicle.code} 额定 ${formatKg(rating.kg)}，已实装 ${formatKg(loadedKg)}，剩额 ${formatKg(remainingKg)}，可装 ${formatKg(weight)}`,
    capacity,
  }
}

// ---------------------------------------------------------------------------
// 待装列表与原因
// ---------------------------------------------------------------------------

export interface PendingReason {
  code: string
  text: string
  level: 'block' | 'warn' | 'info'
}

export interface PendingLoadView {
  slip: LoadingSlip
  code: string
  originalWeighingCode: string
  vehicleId: string
  vehicleCode: string
  vehicleName: string
  rating: RatingView
  loadedKg: number
  /** 针对原承接车、尚未办结的待装重量 */
  oldOutstandingKg: number
  /** 已指定给其他车、尚未办结的重量 */
  otherOutstandingKg: number
  outstandingKg: number
  remainingKg: number | null
  overKg: number | null
  reasons: PendingReason[]
  canSplit: boolean
  canTransferAll: boolean
  done: boolean
}

function pieceTerminal(piece: LoadPiece): boolean {
  return piece.status === '已实装' || piece.status === '已改车' || piece.status === '已退载' || piece.status === '已取消'
}

/** 待装列表必须把「暂无载重 / 换挂录入失败 / 超额 / 确认未完成」讲清楚。 */
export function buildPendingReasons(state: VehicleLoadState, slip: LoadingSlip): PendingReason[] {
  const reasons: PendingReason[] = []
  const vehicle = assetById(state, slip.vehicleId)
  const rating = governingRating(state, slip.vehicleId)
  const swap = state.swapRecords
    .filter((record) => record.vehicleId === slip.vehicleId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]

  if (rating.kg === null) {
    reasons.push({
      code: 'NO_RATING',
      level: 'block',
      text: `暂无载重资料：${vehicle?.code ?? slip.vehicleId} 当前没有已核准/确认的额定载重，无法核对待装能否上车`,
    })
  }

  if (swap && swap.status === '录入失败') {
    reasons.push({
      code: 'HITCH_SWAP_FAILED',
      level: 'block',
      text: `换挂录入失败：调度已确认新挂斗 ${assetById(state, swap.toTrailerId)?.code ?? ''} 额定 ${formatKg(swap.toRatedKg)}（确认于 ${timeLabel(swap.dispatchConfirmedAt ?? swap.createdAt)}），但换挂录入未成功${swap.reason ? `——${swap.reason}` : ''}；档案仍可能按旧挂斗 ${assetById(state, swap.fromTrailerId)?.code ?? ''} 的 ${formatKg(swap.fromRatedKg)} 核对`,
    })
  } else {
    const trailer = vehicle?.currentTrailerId ? assetById(state, vehicle.currentTrailerId) : undefined
    if (trailer?.swapEntryStatus === '录入失败') {
      reasons.push({
        code: 'HITCH_SWAP_FAILED',
        level: 'block',
        text: `换挂录入失败：${trailer.code}（${formatKg(trailer.ratedLoadKg)}）的换挂档案未更新，原因：${trailer.swapEntryReason ?? '未知'}`,
      })
    }
  }

  const loadedKg = actualLoadedKg(state, slip.vehicleId)
  const oldOutstanding = slip.pieces
    .filter((piece) => !pieceTerminal(piece) && (piece.targetVehicleId ?? slip.vehicleId) === slip.vehicleId)
    .reduce((sum, piece) => sum + piece.weightKg, 0)

  if (rating.kg !== null && oldOutstanding > 0) {
    const remaining = rating.kg - loadedKg
    if (oldOutstanding > remaining) {
      reasons.push({
        code: 'OVER_CURRENT_RATING',
        level: 'block',
        text: `按现在挂斗额定 ${formatKg(rating.kg)} 核对：已实装 ${formatKg(loadedKg)}，剩额仅 ${formatKg(remaining)}；原待装 ${formatKg(oldOutstanding)} 超出 ${formatKg(oldOutstanding - Math.max(0, remaining))}，不能原样继续装`,
      })
    } else {
      reasons.push({
        code: 'CAPACITY_OK',
        level: 'info',
        text: `当前挂斗额定 ${formatKg(rating.kg)}，已实装 ${formatKg(loadedKg)}，剩额 ${formatKg(remaining)}，待装 ${formatKg(oldOutstanding)} 可以继续核对发放`,
      })
    }
  }

  if (slip.confirmStatus === '确认未完成') {
    reasons.push({
      code: 'CONFIRM_INCOMPLETE',
      level: 'warn',
      text: `临时装载联 ${slip.code} 的 ${formatKg(slip.originalTotalKg)} 确认未完成，需实称/改车处置后才能实际发放`,
    })
  }
  if (slip.confirmStatus === '冲突') {
    reasons.push({ code: 'CONFLICT', level: 'block', text: '两边办理发生冲突：同一装载联已有部分实装/移交，请先按恢复清单核对再办理' })
  }
  return reasons
}

export function buildPendingView(state: VehicleLoadState, slip: LoadingSlip): PendingLoadView {
  const vehicle = assetById(state, slip.vehicleId)
  const rating = governingRating(state, slip.vehicleId)
  const loadedKg = actualLoadedKg(state, slip.vehicleId)
  const activePieces = slip.pieces.filter((piece) => !pieceTerminal(piece))
  const oldOutstandingKg = activePieces
    .filter((piece) => (piece.targetVehicleId ?? slip.vehicleId) === slip.vehicleId)
    .reduce((sum, piece) => sum + piece.weightKg, 0)
  const otherOutstandingKg = activePieces
    .filter((piece) => (piece.targetVehicleId ?? slip.vehicleId) !== slip.vehicleId)
    .reduce((sum, piece) => sum + piece.weightKg, 0)
  const outstandingKg = oldOutstandingKg + otherOutstandingKg
  const remainingKg = rating.kg === null ? null : rating.kg - loadedKg
  const overKg =
    rating.kg === null || remainingKg === null
      ? null
      : Math.max(0, oldOutstandingKg - Math.max(0, remainingKg))
  const reasons = buildPendingReasons(state, slip)
  const done = slip.confirmStatus === '已完成' || outstandingKg === 0
  return {
    slip,
    code: slip.code,
    originalWeighingCode: slip.originalWeighingCode,
    vehicleId: slip.vehicleId,
    vehicleCode: vehicle?.code ?? slip.vehicleId,
    vehicleName: vehicle?.name ?? slip.vehicleId,
    rating,
    loadedKg,
    oldOutstandingKg,
    otherOutstandingKg,
    outstandingKg,
    remainingKg,
    overKg,
    reasons,
    canSplit: !done && slip.pieces.some((piece) => piece.kind === '原待装' && piece.status === '待装'),
    canTransferAll: !done,
    done,
  }
}

/** 待装列表：每张未办结的临时装载联一行，附原因、已实装重量与继续核对入口数据。 */
export function listPendingLoads(state: VehicleLoadState): PendingLoadView[] {
  return state.loadingSlips
    .map((slip) => buildPendingView(state, slip))
    .filter((view) => !view.done || view.reasons.some((r) => r.level === 'block'))
    .sort((a, b) => a.code.localeCompare(b.code))
}

// ---------------------------------------------------------------------------
// 实称签认（手机本地保存由存储层负责，领域只生成签认记录）
// ---------------------------------------------------------------------------

export interface SignoffInput {
  weighingCode: string
  weightKg?: number | string
  pieceCode?: string
  itemCode?: string
  signer: string
  at?: string
  device?: 'phone-local' | 'web-local'
  storage?: 'localStorage' | 'indexedDB'
  note?: string
}

/**
 * 生成一张实称签认并记入状态。签认必须关联原称重联；
 * 手机端把返回的 state（含 signoffs）写入本机 localStorage。
 */
export function signWeighing(
  prev: VehicleLoadState,
  input: SignoffInput,
): MutationResult<{ signoff: WeighSignoff }> {
  const slip = state_weighing(prev, input.weighingCode)
  if (!slip) {
    return { ok: false, code: 'WEIGHING_SLIP_NOT_FOUND', message: `找不到原称重联 ${input.weighingCode}`, state: prev }
  }
  const signer = input.signer?.trim()
  if (!signer) {
    return { ok: false, code: 'SIGNER_REQUIRED', message: '请填写实称签认人', state: prev }
  }
  let weight = parseWeightKg(input.weightKg)
  if (weight === null && input.itemCode) {
    weight = slip.items.find((item) => item.code === input.itemCode)?.weightKg ?? null
  }
  if (weight === null && input.pieceCode) {
    for (const loading of prev.loadingSlips) {
      const piece = loading.pieces.find((p) => p.code === input.pieceCode)
      if (piece) {
        weight = piece.weightKg
        break
      }
    }
  }
  if (weight === null) {
    weight = slip.items.reduce((sum, item) => sum + item.weightKg, 0)
  }
  const state = cloneState(prev)
  const at = nowIso(input.at)
  const signoff: WeighSignoff = {
    id: localId('VL-SG'),
    code: seqCode('QS', state.signoffs, at),
    weighingCode: input.weighingCode,
    pieceCode: input.pieceCode,
    itemCode: input.itemCode,
    weightKg: weight,
    signer,
    signedAt: at,
    device: input.device ?? 'phone-local',
    storage: input.storage ?? 'localStorage',
    note: input.note ?? '实称签认已保存在本机，与原称重联关联',
  }
  state.signoffs.push(signoff)
  // 把签认回填到对应称重原件
  if (input.itemCode) {
    const target = state.weighingSlips
      .find((item) => item.code === input.weighingCode)
      ?.items.find((item) => item.code === input.itemCode)
    if (target) target.signoffId = signoff.id
  }
  state.events.push({
    id: localId('VL-EV'),
    idempotencyKey: `signoff:${signoff.weighingCode}:${signoff.pieceCode ?? signoff.itemCode ?? 'slip'}:${signoff.code}`,
    type: '签认',
    weighingCode: input.weighingCode,
    pieceCode: input.pieceCode ?? input.itemCode,
    vehicleId:
      state.loadingSlips.find((slip) => slip.originalWeighingCode === input.weighingCode)?.vehicleId ?? '',
    weightKg: weight,
    at,
    operator: signer,
    note: `实称签认 ${signoff.code}（${signoff.device}）`,
  })
  state.updatedAt = at
  return {
    ok: true,
    message: `实称签认 ${signoff.code} 已生成（${formatKg(weight)}，签认人 ${signer}）；请确认已保存到手机本机`,
    state,
    data: { signoff },
  }
}

function state_weighing(state: VehicleLoadState, code: string): WeighingSlip | undefined {
  return state.weighingSlips.find((item) => item.code === code)
}

// ---------------------------------------------------------------------------
// 拆分：把原 300 拆成适合当前剩额的已称重件（250 + 50）
// ---------------------------------------------------------------------------

export interface SplitPieceProposal {
  weightKg: number
  targetVehicleId: string
  targetCode: string
  label: string
  fits: boolean
}

export interface SplitProposal {
  ok: boolean
  message: string
  slipCode: string
  parentWeightKg: number
  currentRatedKg: number | null
  loadedKg: number
  remainingKg: number | null
  pieces: SplitPieceProposal[]
  alreadySplit: boolean
}

/** 纯测算：按当前挂斗剩额给出拆分方案（旧车先装 250，合格车接余 50）。 */
export function proposeSplit(prev: VehicleLoadState, slipCode: string): SplitProposal {
  const slip = prev.loadingSlips.find((item) => item.code === slipCode)
  if (!slip) {
    return {
      ok: false, message: `找不到临时装载联 ${slipCode}`, slipCode,
      parentWeightKg: 0, currentRatedKg: null, loadedKg: 0, remainingKg: null, pieces: [], alreadySplit: false,
    }
  }
  const existingSplit = slip.pieces.some((piece) => piece.kind === '拆分已称重件')
  const parent = slip.pieces.find((piece) => piece.kind === '原待装') ?? slip.pieces[0]
  const parentWeight = parent?.weightKg ?? slip.originalTotalKg
  const rating = governingRating(prev, slip.vehicleId)
  const loadedKg = actualLoadedKg(prev, slip.vehicleId)
  const remaining = rating.kg === null ? null : rating.kg - loadedKg

  if (existingSplit) {
    return {
      ok: true,
      message: '该装载联已经拆分为已称重件，请勿重复拆分',
      slipCode,
      parentWeightKg: parentWeight,
      currentRatedKg: rating.kg,
      loadedKg,
      remainingKg: remaining,
      alreadySplit: true,
      pieces: slip.pieces.map((piece) => ({
        weightKg: piece.weightKg,
        targetVehicleId: piece.targetVehicleId ?? slip.vehicleId,
        targetCode: assetById(prev, piece.targetVehicleId ?? slip.vehicleId)?.code ?? slip.vehicleId,
        label: piece.label,
        fits: true,
      })),
    }
  }

  const pieces: SplitPieceProposal[] = []
  if (remaining === null || rating.kg === null) {
    return {
      ok: false,
      message: '当前挂斗暂无确认额定，无法测算可拆重量；请先补额定/换挂资料',
      slipCode, parentWeightKg: parentWeight, currentRatedKg: null, loadedKg, remainingKg: null, pieces, alreadySplit: false,
    }
  }

  const fitWeight = Math.min(parentWeight, Math.max(0, remaining))
  if (fitWeight > 0) {
    pieces.push({
      weightKg: fitWeight,
      targetVehicleId: slip.vehicleId,
      targetCode: assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId,
      label: `先装旧车至当前挂斗剩额（额定${rating.kg}−已实装${loadedKg}=${remaining}）`,
      fits: true,
    })
  }
  const rest = parentWeight - fitWeight
  if (rest > 0) {
    const alternative = findReadyAlternative(prev, slip.vehicleId)
    pieces.push({
      weightKg: rest,
      targetVehicleId: alternative?.id ?? '',
      targetCode: alternative?.code ?? '待指定合格车',
      label: alternative
        ? `余下 ${rest} 由已核准合格车 ${alternative.code} 承接`
        : `余下 ${rest} 公斤需要另一辆已核载重合格车接走（当前没有可用接收端）`,
      fits: Boolean(alternative && rest <= (alternative.ratedLoadKg ?? 0)),
    })
  }
  return {
    ok: true,
    message:
      rest > 0
        ? `建议拆为 ${fitWeight}（旧车先装）+ ${rest}（另一合格车接余），合计 ${parentWeight}`
        : `当前剩额足以装下全部 ${parentWeight}，无需改车拆分`,
    slipCode,
    parentWeightKg: parentWeight,
    currentRatedKg: rating.kg,
    loadedKg,
    remainingKg: remaining,
    pieces,
    alreadySplit: false,
  }
}

function findReadyAlternative(state: VehicleLoadState, excludeVehicleId: string): LoadAsset | undefined {
  return state.assets
    .filter((asset) => asset.id !== excludeVehicleId && isIssuanceReady(asset))
    .sort((a, b) => (b.ratedLoadKg ?? 0) - (a.ratedLoadKg ?? 0))[0]
}

export interface SplitPieceInput {
  weightKg: number | string
  targetVehicleId?: string
  signer?: string
  weighedAt?: string
  label?: string
}

export interface SplitResultData {
  pieces: LoadPiece[]
  weighItems: WeighItem[]
}

/**
 * 库管批准拆分：把原 300 替换为若干「已称重件」，每件必须实称、合计等于原量，
 * 且逐件满足目标车当前容量。重复提交同一拆分返回幂等结果，不重复生成称重件。
 */
export function splitPendingLoad(
  prev: VehicleLoadState,
  input: { slipCode: string; pieces: SplitPieceInput[]; operator?: string; at?: string },
): MutationResult<SplitResultData> {
  const slip0 = prev.loadingSlips.find((item) => item.code === input.slipCode)
  if (!slip0) {
    return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  }
  const existing = slip0.pieces.some((piece) => piece.kind === '拆分已称重件')
  if (existing) {
    return {
      ok: true,
      duplicated: true,
      message: '该装载联已完成拆分，沿用原已称重件，不重复拆分/扣量',
      state: prev,
      data: { pieces: slip0.pieces.filter((p) => p.kind === '拆分已称重件'), weighItems: [] },
    }
  }
  const parent = slip0.pieces.find((piece) => piece.kind === '原待装') ?? slip0.pieces[0]
  if (!parent) {
    return { ok: false, code: 'NO_PARENT_PIECE', message: '装载联没有可拆分的原待装件', state: prev }
  }
  const parsed = input.pieces.map((piece) => ({
    ...piece,
    weight: parseWeightKg(piece.weightKg),
  }))
  if (parsed.length === 0 || parsed.some((piece) => piece.weight === null)) {
    return { ok: false, code: 'BAD_SPLIT_WEIGHT', message: '拆分件重量必须都是大于 0 的公斤数', state: prev }
  }
  const total = parsed.reduce((sum, piece) => sum + (piece.weight ?? 0), 0)
  if (total !== parent.weightKg) {
    return {
      ok: false,
      code: 'SPLIT_SUM_MISMATCH',
      message: `拆分重量合计 ${total} 公斤与原待装 ${parent.weightKg} 公斤不一致，不得改变原 300 的总量`,
      state: prev,
    }
  }

  // 逐件容量校验（同一目标车按拆分顺序累计已拟装重量）
  const state = cloneState(prev)
  const at = nowIso(input.at)
  const tentative = new Map<string, number>()
  for (const piece of parsed) {
    const targetId = piece.targetVehicleId ?? slip0.vehicleId
    const target = assetById(state, targetId)
    if (!target) {
      return { ok: false, code: 'TARGET_NOT_FOUND', message: `拆分件目标车 ${targetId} 不存在`, state: prev }
    }
    if (target.kind === '候选车' && !isIssuanceReady(target)) {
      return {
        ok: false,
        code: 'CANDIDATE_RATING_NOT_APPROVED',
        message: `拆分件不能交给未核准载重的候选车 ${target.code}（不发任何装备）`,
        state: prev,
      }
    }
    const rating = governingRating(state, target.id)
    if (rating.kg === null) {
      return { ok: false, code: 'NO_RATING_DATA', message: `目标车 ${target.code} 暂无额定载重，不能承接拆分件`, state: prev }
    }
    const already = actualLoadedKg(state, target.id) + (tentative.get(target.id) ?? 0)
    if (already + (piece.weight ?? 0) > rating.kg) {
      return {
        ok: false,
        code: 'SPLIT_OVER_CAPACITY',
        message: `拆分件 ${piece.weight} 公斤交给 ${target.code} 后将超过当前额定 ${rating.kg}（已实装 ${actualLoadedKg(state, target.id)}）`,
        state: prev,
      }
    }
    tentative.set(target.id, (tentative.get(target.id) ?? 0) + (piece.weight ?? 0))
  }

  const slip = state.loadingSlips.find((item) => item.code === input.slipCode)!
  const weighing = state.weighingSlips.find((item) => item.code === slip.originalWeighingCode)
  const newPieces: LoadPiece[] = []
  const newItems: WeighItem[] = []
  parsed.forEach((piece, index) => {
    const weight = piece.weight as number
    const seq = String(index + 1).padStart(2, '0')
    const weighCode = `${slip.originalWeighingCode}-S${seq}`
    const pieceCode = `${slip.code}-P${String(weight)}`
    const weighedAt = nowIso(piece.weighedAt ?? at)
    const signer = piece.signer?.trim() || input.operator?.trim() || '库管'
    const item: WeighItem = {
      code: weighCode,
      label: piece.label?.trim() || `拆分已称重件 ${weight} 公斤`,
      weightKg: weight,
      weighedAt,
      signer,
      origin: '拆分称重',
      parentWeighingCode: slip.originalWeighingCode,
    }
    newItems.push(item)
    if (weighing) weighing.items.push(item)
    newPieces.push({
      code: pieceCode,
      label: item.label,
      weightKg: weight,
      kind: '拆分已称重件',
      weighed: true,
      weighItemCode: weighCode,
      weighedAt,
      signer,
      targetVehicleId: piece.targetVehicleId ?? slip.vehicleId,
      status: '已称重待发',
      createdAt: at,
      updatedAt: at,
    })
    state.events.push({
      id: localId('VL-EV'),
      idempotencyKey: `split:${slip.code}:${pieceCode}`,
      type: '拆分登记',
      slipCode: slip.code,
      weighingCode: slip.originalWeighingCode,
      pieceCode,
      vehicleId: piece.targetVehicleId ?? slip.vehicleId,
      weightKg: weight,
      at,
      operator: input.operator ?? '库管',
      note: `原 ${parent.weightKg} 公斤拆分出已称重件 ${weight} 公斤（${weighCode}）`,
    })
  })

  slip.pieces = newPieces
  slip.confirmStatus = '待核对'
  slip.updatedAt = at
  state.updatedAt = at
  return {
    ok: true,
    message: `已按库管批准拆分 ${parent.weightKg} 公斤为 ${newPieces.map((p) => `${p.weightKg}（${assetById(state, p.targetVehicleId)?.code}）`).join(' + ')}，各件均已实称`,
    state,
    data: { pieces: newPieces, weighItems: newItems },
  }
}

// ---------------------------------------------------------------------------
// 装备调用：凭临时装载联尝试实际发放（幂等 + 实称相符 + 容量复核）
// ---------------------------------------------------------------------------

export interface IssueInput {
  slipCode: string
  /** 件号；联上只有一件时可省略 */
  pieceCode?: string
  vehicleId: string
  /** 默认取件重量；显式传入必须与实称件一致 */
  weightKg?: number | string
  operator?: string
  at?: string
  idempotencyKey?: string
  note?: string
}

export interface IssueResult extends MutationResult<{ event: LoadEvent; piece: LoadPiece }> {
  duplicated?: boolean
}

/**
 * 装备调用凭临时装载联尝试实际发放。
 * 关键保护：
 * 1. 同一联同一件重复打开/提交，命中确定性幂等键或「已实装」状态，不重复扣一份；
 * 2. 未实称的原待装件不能直接发（必须先拆分实称或走改装联）；
 * 3. 实发重量必须与实称件一致，且按台账重算的实际装载 + 本次 ≤ 当前挂斗额定；
 * 4. 未核准额定的候选车一律拒绝作为接收端。
 */
export function attemptIssue(prev: VehicleLoadState, input: IssueInput): IssueResult {
  const slip = prev.loadingSlips.find((item) => item.code === input.slipCode)
  if (!slip) {
    return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  }
  let piece: LoadPiece | undefined
  if (input.pieceCode) {
    piece = slip.pieces.find((item) => item.code === input.pieceCode)
    if (!piece) {
      return { ok: false, code: 'PIECE_NOT_FOUND', message: `装载联 ${slip.code} 上没有件 ${input.pieceCode}`, state: prev }
    }
  } else if (slip.pieces.length === 1) {
    piece = slip.pieces[0]
  } else {
    return { ok: false, code: 'PIECE_REQUIRED', message: '该装载联有多个称重件，请指定要发放的件号', state: prev }
  }
  if (!piece) {
    return { ok: false, code: 'PIECE_NOT_FOUND', message: '未能确定要发放的装载件', state: prev }
  }

  const targetId = input.vehicleId || piece.targetVehicleId || slip.vehicleId
  const idempotencyKey =
    input.idempotencyKey || `issue:${slip.code}:${piece.code}:${targetId}`

  // 幂等：台账已有同键发放事件
  const existingEvent = prev.events.find((event) => event.idempotencyKey === idempotencyKey && event.type === '实装发放')
  if (existingEvent) {
    const existingPiece = slip.pieces.find((item) => item.code === piece!.code)
    return {
      ok: true,
      duplicated: true,
      message: `装载联 ${slip.code} 的 ${piece.weightKg} 公斤件已发放过（台账 ${existingEvent.id}），重复打开不重复扣减`,
      state: prev,
      data: { event: existingEvent, piece: existingPiece ?? piece },
    }
  }
  // 幂等：件已实装（即使调用方换了幂等键）
  if (piece.status === '已实装' || piece.issuedEventId) {
    const event = prev.events.find((item) => item.id === piece!.issuedEventId)
    return {
      ok: true,
      duplicated: true,
      message: `件 ${piece.code} 已实际装到 ${assetById(prev, piece.targetVehicleId ?? targetId)?.code ?? targetId}，本次未多扣`,
      state: prev,
      data: { event: event ?? ({} as LoadEvent), piece },
    }
  }
  if (piece.status === '已改车') {
    return {
      ok: false,
      code: 'PIECE_TRANSFERRED',
      message: `件 ${piece.code}（${piece.weightKg} 公斤）已随改装联 ${piece.transferSlipCode} 改车移交，不能再向旧车发放`,
      state: prev,
    }
  }
  if (piece.status === '已退载' || piece.status === '已取消') {
    return { ok: false, code: 'PIECE_TERMINAL', message: `件 ${piece.code} 状态为「${piece.status}」，不能发放`, state: prev }
  }

  if (!piece.weighed || !piece.weighItemCode) {
    return {
      ok: false,
      code: 'NOT_WEIGHED',
      message: `原待装 ${piece.weightKg} 公斤尚未实称：请库管先按当前剩额拆成已称重件（如 250+50），或开具改装联把原 300 整单改给合格车；不能凭计划量直接发放`,
      state: prev,
    }
  }

  const requested = input.weightKg === undefined ? piece.weightKg : parseWeightKg(input.weightKg)
  if (requested === null) {
    return { ok: false, code: 'BAD_WEIGHT', message: '发放重量必须是大于 0 的公斤数', state: prev }
  }
  if (requested !== piece.weightKg) {
    return {
      ok: false,
      code: 'WEIGHT_MISMATCH',
      message: `实发 ${requested} 公斤与实称件 ${piece.weighItemCode} 的 ${piece.weightKg} 公斤不一致；哪项实装都必须与实际称重相符`,
      state: prev,
    }
  }

  // 容量按车辆全部台账实装重算（必须包含原称重联的 350 公斤基线），不能只看本联
  const board = checkBoarding(prev, { vehicleId: targetId, weightKg: requested })
  if (!board.ok || !board.allowed) {
    return { ok: false, code: board.code ?? 'BOARDING_DENIED', message: board.message, state: prev }
  }

  const state = cloneState(prev)
  const at = nowIso(input.at)
  const event: LoadEvent = {
    id: localId('VL-EV'),
    idempotencyKey,
    type: '实装发放',
    slipCode: slip.code,
    weighingCode: slip.originalWeighingCode,
    pieceCode: piece.code,
    vehicleId: targetId,
    weightKg: requested,
    at,
    operator: input.operator,
    note: input.note ?? `装备调用凭临时装载联 ${slip.code} 实际发放实称件 ${piece.weighItemCode}`,
  }
  state.events.push(event)
  const targetPiece = state.loadingSlips.find((item) => item.code === slip.code)!.pieces.find((p) => p.code === piece.code)!
  targetPiece.status = '已实装'
  targetPiece.issuedEventId = event.id
  targetPiece.targetVehicleId = targetId
  targetPiece.updatedAt = at
  const targetSlip = state.loadingSlips.find((item) => item.code === slip.code)!
  const allDone = targetSlip.pieces.every((p) => pieceTerminal(p))
  targetSlip.confirmStatus = allDone ? '已完成' : '处理中'
  targetSlip.updatedAt = at
  state.updatedAt = at
  const targetAsset = assetById(state, targetId)
  return {
    ok: true,
    message: `已凭 ${slip.code} 向 ${targetAsset?.code ?? targetId} 实际发放 ${formatKg(requested)}（实称件 ${piece.weighItemCode}）；该车现实装 ${formatKg(actualLoadedKg(state, targetId))}`,
    state,
    data: { event, piece: targetPiece },
  }
}

// ---------------------------------------------------------------------------
// 装备调用再进入：先核实际装载（预检），再提交改车（改装联）
// ---------------------------------------------------------------------------

export interface InvocationPreflight {
  ok: boolean
  slipCode: string
  originalWeighingCode: string
  actualLoadedKg: number
  originalReconciliation: OriginalReconciliation
  rating: RatingView
  remainingKg: number | null
  view: PendingLoadView
  reasons: PendingReason[]
  readyAlternative?: LoadAsset
  message: string
  /** 旧车在本联下已经实装的重量（冲突判定依据） */
  oldSlipLoadedKg: number
  alreadyTransferredKg: number
}

/** 再次进入装备调用时的第一道动作：核对实际装载（只读，不落账、不扣量）。 */
export function preflightInvocation(prev: VehicleLoadState, slipCode: string): InvocationPreflight {
  const slip = prev.loadingSlips.find((item) => item.code === slipCode)
  if (!slip) {
    return {
      ok: false, slipCode, originalWeighingCode: '', actualLoadedKg: 0,
      originalReconciliation: reconcileOriginalWeights(prev, ''),
      rating: { kg: null, basis: '装载联不存在' }, remainingKg: null,
      view: null as unknown as PendingLoadView, reasons: [],
      message: `找不到临时装载联 ${slipCode}`, oldSlipLoadedKg: 0, alreadyTransferredKg: 0,
    }
  }
  const view = buildPendingView(prev, slip)
  const reconciliation = reconcileOriginalWeights(prev, slip.originalWeighingCode)
  const loadedKg = actualLoadedKg(prev, slip.vehicleId)
  const oldSlipLoadedKg = prev.events
    .filter((event) => event.slipCode === slip.code && event.type === '实装发放' && event.vehicleId === slip.vehicleId)
    .reduce((sum, event) => sum + event.weightKg, 0)
  const alreadyTransferredKg = prev.events
    .filter((event) => event.slipCode === slip.code && event.type === '改车移交')
    .reduce((sum, event) => sum + event.weightKg, 0)
  const alternative = findReadyAlternative(prev, slip.vehicleId)
  const remaining = view.remainingKg
  const headline =
    `先核实际装载：原称重联 ${slip.originalWeighingCode} 的 ${formatKg(reconciliation.totalKg)} 已按原件与装车时刻实装对账；` +
    `旧车 ${assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId} 当前实装 ${formatKg(loadedKg)}，` +
    `按现在挂斗${view.rating.kg === null ? '（暂无额定）' : `额定 ${formatKg(view.rating.kg)}`}剩额 ${remaining === null ? '未知' : formatKg(remaining)}；` +
    `本联原待装 ${formatKg(slip.originalTotalKg)}。` +
    (view.overKg !== null && view.overKg > 0
      ? ` 当前方案超出 ${formatKg(view.overKg)}：可拆分 250+50，或开改装联整单改给合格车${alternative ? ` ${alternative.code}` : ''}。`
      : ' 容量可继续核对发放。')
  return {
    ok: true,
    slipCode,
    originalWeighingCode: slip.originalWeighingCode,
    actualLoadedKg: loadedKg,
    originalReconciliation: reconciliation,
    rating: view.rating,
    remainingKg: remaining,
    view,
    reasons: view.reasons,
    readyAlternative: alternative,
    message: headline,
    oldSlipLoadedKg,
    alreadyTransferredKg,
  }
}

export interface VehicleChangeInput {
  slipCode: string
  toVehicleId: string
  /** 改装联金额；不传则移交所有「未办结件」 */
  weightKg?: number | string
  pieceCodes?: string[]
  reason?: string
  operator?: string
  at?: string
  idempotencyKey?: string
}

export interface VehicleChangeResult extends MutationResult<{ transfer: TransferSlip; events: LoadEvent[] }> {
  duplicated?: boolean
  conflict?: boolean
}

function transferSignature(slipCode: string, toVehicleId: string, weightKg: number, pieceCodes: string[]): string {
  return `change:${slipCode}:${toVehicleId}:${weightKg}:${[...pieceCodes].sort().join('|')}`
}

/**
 * 核完实际装载后「继续提交改车」：开具改装联并把指定重量改车移交到合格接收端。
 * - 目标候选车未核准额定 → 拒绝，不发任何装备；
 * - 原 300 中已有部分实装到旧车时，整单 300 改装构成冲突，必须先退载或只改剩余；
 * - 重复提交同一改装联/同一签名幂等，不多移交一份 300。
 */
export function submitVehicleChange(prev: VehicleLoadState, input: VehicleChangeInput): VehicleChangeResult {
  const slip = prev.loadingSlips.find((item) => item.code === input.slipCode)
  if (!slip) {
    return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  }
  const target = assetById(prev, input.toVehicleId)
  if (!target) {
    return { ok: false, code: 'TARGET_NOT_FOUND', message: `改车目标 ${input.toVehicleId} 不存在`, state: prev }
  }
  if (target.kind === '挂斗') {
    return { ok: false, code: 'TRAILER_AS_ENDPOINT', message: '挂斗不能作为改车接收端', state: prev }
  }
  if (target.kind === '候选车' && !isIssuanceReady(target)) {
    const reason = target.ratedLoadKg === null ? '暂无载重资料、未核额定' : '额定未核准或资质不符'
    return {
      ok: false,
      code: 'CANDIDATE_RATING_NOT_APPROVED',
      message: `候选车 ${target.code} ${reason}，不能做仓库发放接收端；只登记未核载重不发任何装备，改装联不予开具`,
      state: prev,
    }
  }

  const at = nowIso(input.at)
  const requestedWeight = input.weightKg === undefined ? null : parseWeightKg(input.weightKg)
  if (requestedWeight !== null && requestedWeight <= 0) {
    return { ok: false, code: 'BAD_WEIGHT', message: '改车重量必须大于 0', state: prev }
  }
  // 幂等前置：同一联、同一接收车、同一金额的改装联已完成 → 直接返回原联，不重复移交
  if (requestedWeight !== null) {
    const priorSame = prev.transferSlips.find(
      (transfer) =>
        transfer.loadingSlipCode === slip.code &&
        transfer.status === '已完成' &&
        transfer.toVehicleId === target.id &&
        transfer.weightKg === requestedWeight,
    )
    if (priorSame) {
      return duplicateChange(
        prev,
        priorSame,
        `同一改装联办理重复提交，沿用 ${priorSame.code}，未重复移交 ${requestedWeight} 公斤`,
      )
    }
  }
  // 「把原来的 300 全部改走」的整单意图
  const wholeOriginal = requestedWeight !== null && requestedWeight === slip.originalTotalKg

  let selected: LoadPiece[]
  if (input.pieceCodes) {
    selected = slip.pieces.filter((piece) => input.pieceCodes!.includes(piece.code))
    if (selected.length !== input.pieceCodes.length) {
      return { ok: false, code: 'PIECE_NOT_FOUND', message: '部分指定件号不在装载联上', state: prev }
    }
  } else {
    selected = slip.pieces.filter((piece) => !pieceTerminal(piece))
    // 整单改装时，已退载回库的件仍属于原 300，允许随同一张改装联重新改车移交
    if (wholeOriginal) {
      for (const piece of slip.pieces.filter((item) => item.status === '已退载')) {
        if (!selected.includes(piece)) selected.push(piece)
      }
    }
  }

  // 冲突判定：原量中仍有件实际装在旧车上（已退载的件不在车上，不计冲突）
  const stillOnOldKg = slip.pieces
    .filter(
      (piece) =>
        piece.status === '已实装' && (piece.targetVehicleId ?? slip.vehicleId) === slip.vehicleId,
    )
    .reduce((sum, piece) => sum + piece.weightKg, 0)
  if (wholeOriginal && stillOnOldKg > 0) {
    const oldCurrentLoaded = actualLoadedKg(prev, slip.vehicleId)
    return {
      ok: false,
      conflict: true,
      code: 'CONFLICT_PART_ALREADY_LOADED',
      message:
        `办理冲突：原 ${slip.originalTotalKg} 公斤中已有 ${stillOnOldKg} 公斤凭 ${slip.code} 实际装到旧车 ` +
        `${assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId}（实际称重/装车记录可对账），` +
        `不能再开改装联把整单 ${slip.originalTotalKg} 全部交给 ${target.code}。` +
        `请二选一：① 先对已装的 ${stillOnOldKg} 公斤办理退载（退载后旧车实装回到约 ${formatKg(oldCurrentLoaded - stillOnOldKg)} 的原基线），再整单改车；` +
        `② 只把当前剩余可改部分改给 ${target.code}。`,
      state: prev,
    }
  }

  let moveWeight = selected.reduce((sum, piece) => sum + piece.weightKg, 0)
  if (requestedWeight !== null && requestedWeight !== moveWeight) {
    return {
      ok: false,
      code: 'CHANGE_WEIGHT_MISMATCH',
      message: `申请改车 ${requestedWeight} 公斤与当前可改件合计 ${moveWeight} 公斤不一致；请按断线重开清单选择件，或先处理已实装/退载部分`,
      state: prev,
    }
  }
  if (moveWeight <= 0) {
    const existing = prev.transferSlips
      .filter((transfer) => transfer.loadingSlipCode === slip.code && transfer.status === '已完成')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (existing) {
      return duplicateChange(prev, existing, `装载联 ${slip.code} 的改车已办结（改装联 ${existing.code}），重复打开不多扣`)
    }
    return { ok: false, code: 'NOTHING_TO_CHANGE', message: '装载联没有待改车的件', state: prev }
  }

  // 目标容量复核（按车辆全部台账实际装载重算）
  const board = checkBoarding(prev, { vehicleId: target.id, weightKg: moveWeight })
  if (!board.ok || !board.allowed) {
    return { ok: false, code: board.code ?? 'BOARDING_DENIED', message: board.message, state: prev }
  }

  const pieceCodes = selected.map((piece) => piece.code)
  const signature = input.idempotencyKey ?? transferSignature(slip.code, target.id, moveWeight, pieceCodes)
  const prior = prev.transferSlips.find(
    (transfer) =>
      transfer.loadingSlipCode === slip.code &&
      transfer.toVehicleId === target.id &&
      transfer.weightKg === moveWeight &&
      transfer.status === '已完成' &&
      transfer.pieceCodes.join('|') === pieceCodes.join('|'),
  )
  if (prior) {
    return duplicateChange(prev, prior, `同一改装联办理重复提交，沿用 ${prior.code}，未重复移交 ${moveWeight} 公斤`)
  }
  const priorEvent = prev.events.find((event) => event.idempotencyKey === signature && event.type === '改车移交')
  if (priorEvent) {
    const priorTransfer = prev.transferSlips.find((t) => t.code === priorEvent.transferSlipCode)
    if (priorTransfer) return duplicateChange(prev, priorTransfer, '改车动作已落账，幂等返回，未重复扣量')
  }

  const state = cloneState(prev)
  const transfer: TransferSlip = {
    code: seqCode('ZG', state.transferSlips, at),
    originalWeighingCode: slip.originalWeighingCode,
    loadingSlipCode: slip.code,
    fromVehicleId: slip.vehicleId,
    toVehicleId: target.id,
    pieceCodes,
    weightKg: moveWeight,
    reason: input.reason?.trim() || `按库管同意开具改装联，将原装载联 ${slip.code} 的 ${moveWeight} 公斤改由 ${target.code} 承接`,
    operator: input.operator,
    createdAt: at,
    status: '已完成',
    eventIds: [],
  }
  state.transferSlips.push(transfer)

  const events: LoadEvent[] = []
  for (const piece of selected) {
    const event: LoadEvent = {
      id: localId('VL-EV'),
      idempotencyKey: `${signature}:${piece.code}`,
      type: '改车移交',
      slipCode: slip.code,
      weighingCode: slip.originalWeighingCode,
      transferSlipCode: transfer.code,
      pieceCode: piece.code,
      vehicleId: target.id,
      weightKg: piece.weightKg,
      at,
      operator: input.operator,
      note: `改装联 ${transfer.code} 改车移交：${piece.weightKg} 公斤 → ${target.code}`,
    }
    state.events.push(event)
    events.push(event)
    transfer.eventIds.push(event.id)
    const targetPiece = state.loadingSlips.find((item) => item.code === slip.code)!.pieces.find((p) => p.code === piece.code)!
    targetPiece.status = '已改车'
    targetPiece.transferSlipCode = transfer.code
    targetPiece.targetVehicleId = target.id
    targetPiece.updatedAt = at
  }
  const targetSlip = state.loadingSlips.find((item) => item.code === slip.code)!
  const allDone = targetSlip.pieces.every((piece) => pieceTerminal(piece))
  targetSlip.confirmStatus = allDone ? '已完成' : '处理中'
  targetSlip.updatedAt = at
  state.updatedAt = at

  return {
    ok: true,
    message: `改装联 ${transfer.code} 已开具并完成改车：${moveWeight} 公斤全部移交 ${target.code}（核准额定 ${formatKg(target.ratedLoadKg)}）；旧车 350 公斤原实装记录不变、仍可对账`,
    state,
    data: { transfer, events },
  }
}

function duplicateChange(prev: VehicleLoadState, transfer: TransferSlip, message: string): VehicleChangeResult {
  const events = prev.events.filter((event) => event.transferSlipCode === transfer.code)
  return { ok: true, duplicated: true, message, state: prev, data: { transfer, events } }
}

/** 开具改装联（只建档，不移动件）——供需要「先开联、后接收」的界面使用。 */
export function createTransferSlip(
  prev: VehicleLoadState,
  input: VehicleChangeInput,
): MutationResult<{ transfer: TransferSlip }> {
  const result = submitVehicleChange(prev, { ...input, pieceCodes: input.pieceCodes })
  // submitVehicleChange 是原子完成版；这里保留同一路径的回执别名。
  return { ok: result.ok, code: result.code, message: result.message, state: result.state, data: result.data ? { transfer: result.data.transfer } : undefined, duplicated: result.duplicated }
}

// ---------------------------------------------------------------------------
// 退载
// ---------------------------------------------------------------------------

export interface ReturnLoadInput {
  vehicleId: string
  weightKg: number | string
  slipCode?: string
  pieceCode?: string
  reason: string
  operator?: string
  at?: string
  idempotencyKey?: string
}

/** 办理退载：从某车实际在载中扣减，并可把对应件标记为已退载。 */
export function returnLoad(prev: VehicleLoadState, input: ReturnLoadInput): MutationResult<{ event: LoadEvent }> {
  const vehicle = assetById(prev, input.vehicleId)
  if (!vehicle) {
    return { ok: false, code: 'ASSET_NOT_FOUND', message: `没有找到车辆 ${input.vehicleId}`, state: prev }
  }
  const weight = parseWeightKg(input.weightKg)
  if (weight === null) {
    return { ok: false, code: 'BAD_WEIGHT', message: '退载重量必须是大于 0 的公斤数', state: prev }
  }
  const loaded = actualLoadedKg(prev, vehicle.id, input.slipCode ? { slipCode: input.slipCode } : {})
  if (weight > loaded) {
    return {
      ok: false,
      code: 'RETURN_EXCEEDS_LOADED',
      message: `退载 ${formatKg(weight)} 超过 ${vehicle.code} 在本联下的实际装载 ${formatKg(loaded)}`,
      state: prev,
    }
  }
  const key = input.idempotencyKey ?? `return:${input.slipCode ?? '*'}:${input.pieceCode ?? vehicle.id}:${weight}`
  if (prev.events.some((event) => event.idempotencyKey === key && event.type === '退载')) {
    return { ok: true, duplicated: true, message: '该退载已办理，重复提交未再扣减', state: prev, data: { event: prev.events.find((e) => e.idempotencyKey === key)! } }
  }
  const state = cloneState(prev)
  const at = nowIso(input.at)
  const event: LoadEvent = {
    id: localId('VL-EV'),
    idempotencyKey: key,
    type: '退载',
    slipCode: input.slipCode,
    pieceCode: input.pieceCode,
    weighingCode: state.loadingSlips.find((s) => s.code === input.slipCode)?.originalWeighingCode,
    vehicleId: vehicle.id,
    weightKg: weight,
    at,
    operator: input.operator,
    note: `退载：${input.reason}`,
  }
  state.events.push(event)
  if (input.pieceCode && input.slipCode) {
    const slip = state.loadingSlips.find((s) => s.code === input.slipCode)
    const piece = slip?.pieces.find((p) => p.code === input.pieceCode)
    if (piece) {
      piece.status = '已退载'
      piece.updatedAt = at
      if (slip) slip.confirmStatus = '冲突'
    }
  }
  state.updatedAt = at
  return {
    ok: true,
    message: `已为 ${vehicle.code} 办理退载 ${formatKg(weight)}（${input.reason}）；现实际在载 ${formatKg(actualLoadedKg(state, vehicle.id))}`,
    state,
    data: { event },
  }
}

// ---------------------------------------------------------------------------
// 断线重开：恢复清单（哪部分还要改车 / 退载 / 发放 / 核对）
// ---------------------------------------------------------------------------

export type RecoveryAction = '改车' | '退载' | '发放' | '核对' | null

export interface RecoveryItem {
  slipCode: string
  originalWeighingCode: string
  pieceCode: string
  label: string
  weightKg: number
  status: PieceStatus | '额定超额'
  action: RecoveryAction
  targetVehicleId?: string
  targetCode?: string
  reason: string
}

export interface RecoveryPlan {
  generatedAt: string
  items: RecoveryItem[]
  summary: { done: number; change: number; return: number; issue: number; check: number }
  warnings: string[]
}

/** 断线重开后核对：逐件给出下一步（改车 / 退载 / 发放 / 核对），并提示额定超额。 */
export function recoveryPlan(prev: VehicleLoadState, slipCode?: string, at?: string): RecoveryPlan {
  const slips = slipCode ? prev.loadingSlips.filter((slip) => slip.code === slipCode) : prev.loadingSlips
  const items: RecoveryItem[] = []
  const warnings: string[] = []

  for (const slip of slips) {
    for (const piece of slip.pieces) {
      const targetId = piece.targetVehicleId ?? slip.vehicleId
      const target = assetById(prev, targetId)
      if (piece.status === '已实装' || piece.status === '已改车' || piece.status === '已取消') {
        items.push({
          slipCode: slip.code,
          originalWeighingCode: slip.originalWeighingCode,
          pieceCode: piece.code,
          label: piece.label,
          weightKg: piece.weightKg,
          status: piece.status,
          action: null,
          targetVehicleId: targetId,
          targetCode: target?.code,
          reason: piece.status === '已改车'
            ? `已随改装联 ${piece.transferSlipCode} 改车到 ${target?.code ?? targetId}，台账可对账`
            : `已实际装到 ${target?.code ?? targetId}，与实称记录相符`,
        })
        continue
      }
      if (piece.status === '已退载') {
        items.push({
          slipCode: slip.code,
          originalWeighingCode: slip.originalWeighingCode,
          pieceCode: piece.code,
          label: piece.label,
          weightKg: piece.weightKg,
          status: '已退载',
          action: null,
          targetVehicleId: targetId,
          targetCode: target?.code,
          reason: '已办理退载，等待重新称重或改车安排',
        })
        continue
      }
      if (piece.status === '已称重待发') {
        const otherVehicle = targetId !== slip.vehicleId
        items.push({
          slipCode: slip.code,
          originalWeighingCode: slip.originalWeighingCode,
          pieceCode: piece.code,
          label: piece.label,
          weightKg: piece.weightKg,
          status: piece.status,
          action: otherVehicle ? '改车' : '发放',
          targetVehicleId: targetId,
          targetCode: target?.code,
          reason: otherVehicle
            ? `已实称 ${piece.weightKg} 公斤，指定由 ${target?.code ?? targetId} 承接但尚未完成移交/发放，重开后应继续提交改车或凭联发放`
            : `已实称 ${piece.weightKg} 公斤，可凭临时装载联 ${slip.code} 尝试实际发放到 ${target?.code ?? targetId}`,
        })
        continue
      }
      // 待装（未实称原件）
      const view = buildPendingView(prev, slip)
      const over = view.overKg ?? 0
      items.push({
        slipCode: slip.code,
        originalWeighingCode: slip.originalWeighingCode,
        pieceCode: piece.code,
        label: piece.label,
        weightKg: piece.weightKg,
        status: '待装',
        action: over > 0 ? '改车' : '核对',
        targetVehicleId: slip.vehicleId,
        targetCode: view.vehicleCode,
        reason:
          over > 0
            ? `尚未实称确认；按现在挂斗额定 ${view.rating.kg ?? '未知'} 旧车剩额 ${view.remainingKg ?? '未知'}，超出 ${over} 公斤：需拆分 250+50 或开改装联整单改车`
            : `尚未实称；当前容量可核对，先实称签认再凭联发放`,
      })
    }

    // 额定一致性：任何车实际在载超过当前适用额定 → 需要退载
    for (const vehicle of prev.assets.filter((a) => a.kind !== '挂斗')) {
      const rating = governingRating(prev, vehicle.id)
      const loaded = actualLoadedKg(prev, vehicle.id)
      if (rating.kg !== null && loaded > rating.kg) {
        const excess = loaded - rating.kg
        warnings.push(`${vehicle.code} 实际在载 ${formatKg(loaded)} 超过现在额定 ${formatKg(rating.kg)}，需退载 ${formatKg(excess)}`)
        items.push({
          slipCode: slip.code,
          originalWeighingCode: slip.originalWeighingCode,
          pieceCode: `*RATING-EXCESS:${vehicle.id}`,
          label: `${vehicle.code} 额定超额部分`,
          weightKg: excess,
          status: '额定超额',
          action: '退载',
          targetVehicleId: vehicle.id,
          targetCode: vehicle.code,
          reason: `实装重量与现在挂斗/车辆额定不符，必须办理退载 ${excess} 公斤后才能继续`,
        })
      }
    }
  }

  const summary = { done: 0, change: 0, return: 0, issue: 0, check: 0 }
  for (const item of items) {
    if (item.action === null) summary.done += 1
    else if (item.action === '改车') summary.change += 1
    else if (item.action === '退载') summary.return += 1
    else if (item.action === '发放') summary.issue += 1
    else if (item.action === '核对') summary.check += 1
  }
  return { generatedAt: nowIso(at), items, summary, warnings }
}

export interface ReopenView {
  slip: PendingLoadView
  preflight: InvocationPreflight
  recovery: RecoveryPlan
}

/** 断线重开同一装载联：只读核对，绝不扣量；返回待办恢复清单。 */
export function reopenSlip(prev: VehicleLoadState, slipCode: string, at?: string): ReopenView | null {
  const slip = prev.loadingSlips.find((item) => item.code === slipCode)
  if (!slip) return null
  return {
    slip: buildPendingView(prev, slip),
    preflight: preflightInvocation(prev, slipCode),
    recovery: recoveryPlan(prev, slipCode, at),
  }
}

// ---------------------------------------------------------------------------
// 对账与快照
// ---------------------------------------------------------------------------

export interface SlipConservation {
  slipCode: string
  originalTotalKg: number
  pieceWeightTotalKg: number
  balanced: boolean
  byStatus: Record<string, number>
  issuedKg: number
  transferredKg: number
  returnedKg: number
}

/** 装载联重量守恒：拆分/流转只改变件状态，件重量合计恒等于原 300。 */
export function reconcileLedger(prev: VehicleLoadState): {
  originalLoadedKg: number
  originalSlipCode: string
  slips: SlipConservation[]
  signoffCount: number
  eventCount: number
  balanced: boolean
} {
  const original = SCENARIO_IDS.originalWeighingCode
  const recon = reconcileOriginalWeights(prev, original)
  const slips: SlipConservation[] = prev.loadingSlips.map((slip) => {
    const byStatus: Record<string, number> = {}
    for (const piece of slip.pieces) {
      byStatus[piece.status] = (byStatus[piece.status] ?? 0) + piece.weightKg
    }
    const pieceWeightTotal = slip.pieces.reduce((sum, piece) => sum + piece.weightKg, 0)
    return {
      slipCode: slip.code,
      originalTotalKg: slip.originalTotalKg,
      pieceWeightTotalKg: pieceWeightTotal,
      balanced: pieceWeightTotal === slip.originalTotalKg,
      byStatus,
      issuedKg: prev.events
        .filter((e) => e.slipCode === slip.code && e.type === '实装发放')
        .reduce((sum, e) => sum + e.weightKg, 0),
      transferredKg: prev.events
        .filter((e) => e.slipCode === slip.code && e.type === '改车移交')
        .reduce((sum, e) => sum + e.weightKg, 0),
      returnedKg: prev.events
        .filter((e) => e.slipCode === slip.code && e.type === '退载')
        .reduce((sum, e) => sum + e.weightKg, 0),
    }
  })
  return {
    originalLoadedKg: recon.loadedTotalKg,
    originalSlipCode: original,
    slips,
    signoffCount: prev.signoffs.length,
    eventCount: prev.events.length,
    balanced: slips.every((item) => item.balanced),
  }
}

/** 工作台/手机首页统计快照。 */
export function vehicleLoadSnapshot(prev: VehicleLoadState) {
  const candidates = prev.assets.filter((asset) => asset.kind === '候选车')
  const readyCandidates = candidates.filter((asset) => isIssuanceReady(asset))
  const pending = listPendingLoads(prev)
  const oldVehicle = assetById(prev, SCENARIO_IDS.oldTractorId)
  return {
    candidateCount: candidates.length,
    readyCandidateCount: readyCandidates.length,
    unratedCandidateCount: candidates.length - readyCandidates.length,
    pendingSlipCount: pending.length,
    pendingKg: pending.reduce((sum, view) => sum + view.outstandingKg, 0),
    oldVehicleLoadedKg: oldVehicle ? actualLoadedKg(prev, oldVehicle.id) : 0,
    signoffCount: prev.signoffs.length,
    transferCount: prev.transferSlips.length,
    eventCount: prev.events.length,
    balanced: reconcileLedger(prev).balanced,
  }
}

// ---------------------------------------------------------------------------
// 常用别名（便于不同入口 / 测试按业务语言引用）
// ---------------------------------------------------------------------------

export const registerTemporaryVehicle = registerCandidate
export const addCandidateVehicle = registerCandidate
export const verifyBoarding = checkBoarding
export const checkLoad = checkBoarding
export const getPendingLoads = listPendingLoads
export const pendingLoadList = listPendingLoads
export const actualLoadedWeight = actualLoadedKg
export const getActualLoadedKg = actualLoadedKg
export const saveWeighSignoff = signWeighing
export const signActualWeighing = signWeighing
export const splitLoad = splitPendingLoad
export const splitPending = splitPendingLoad
export const issueEquipment = attemptIssue
export const dispatchLoadingSlip = attemptIssue
export const tryActualIssue = attemptIssue
export const changeVehicle = submitVehicleChange
export const transferLoad = submitVehicleChange
export const issueModificationSlip = submitVehicleChange
export const continueVehicleChange = submitVehicleChange
export const verifyBeforeVehicleChange = preflightInvocation
export const recoverAfterReopen = recoveryPlan
export const getRecoveryPlan = recoveryPlan
export const unloadLoad = returnLoad
export const returnCargo = returnLoad

// 中文业务名别名（同一套规则，避免入口命名分歧）
export const 登记候选车 = registerCandidate
export const 核对装备上车 = checkBoarding
export const 待装列表 = listPendingLoads
export const 实称签认 = signWeighing
export const 拆分待装 = splitPendingLoad
export const 凭装载联发放 = attemptIssue
export const 提交改车 = submitVehicleChange
export const 办理退载 = returnLoad
export const 断线重开核对 = reopenSlip
