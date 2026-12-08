/**
 * 手机端「车辆装载核对」纯逻辑核心（无依赖 ESM）。
 * 与 src/domain/vehicle-load.ts 的规则、编号、状态形状保持一致，
 * 共用 localStorage 键 flood-control-patrol:vehicle-load:v1，
 * 使手机页 /desk/vehicle.html 与工作台 /vehicle-load 在同一设备上看到同一张原称重联。
 * 本文件同时被 vitest（tests/desk-load-core.test.ts）直接覆盖。
 */

export const STORAGE_KEY = 'flood-control-patrol:vehicle-load:v1'

export const SCENARIO_IDS = Object.freeze({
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
})

let idCounter = 0
function localId(prefix) {
  idCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`
}
export function parseWeightKg(input) {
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
export function formatKg(kg) {
  if (kg === null || kg === undefined || Number.isNaN(Number(kg))) return '—'
  return `${Math.round(Number(kg))} 公斤`
}
export function timeLabel(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
function nowIso(at) {
  return at && at.trim() ? at.trim() : new Date().toISOString()
}
function clone(value) {
  return JSON.parse(JSON.stringify(value))
}
function dateSlug(at) {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return 'NOW'
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
}
function seqCode(prefix, existing, at) {
  const marker = `${prefix}-${dateSlug(at)}-`
  let max = 0
  for (const item of existing) {
    if (item.code && item.code.startsWith(marker)) {
      const match = /(\d+)$/.exec(item.code.slice(marker.length))
      if (match) max = Math.max(max, Number(match[1]))
    }
  }
  return `${marker}${String(max + 1).padStart(3, '0')}`
}

export function createScenarioState(at = '2026-12-08T09:00:00+08:00') {
  const s = SCENARIO_IDS
  return {
    version: 1,
    createdAt: '2026-12-08T09:00:00+08:00',
    updatedAt: at,
    assets: [
      {
        id: s.oldTractorId, code: s.oldPlate, name: '旧车 · 物资运输卡车（原承接车）', kind: '牵引车',
        plate: s.oldPlate, ratedLoadKg: 5000, ratingStatus: '已核准', qualified: true,
        qualificationNote: '营运资质齐全', currentTrailerId: s.newTrailerId, driver: '老黄',
        status: '在场，已实装350公斤', createdAt: '2026-12-01T08:00:00+08:00', updatedAt: at,
      },
      {
        id: s.oldTrailerId, code: s.oldTrailerCode, name: '旧挂斗（额定900公斤）', kind: '挂斗',
        ratedLoadKg: s.oldRatedKg, ratingStatus: '已核准', ratingConfirmedAt: '2026-01-10T09:00:00+08:00',
        qualified: true, status: '已换下', createdAt: '2026-01-10T09:00:00+08:00', updatedAt: '2026-12-08T07:50:00+08:00',
      },
      {
        id: s.newTrailerId, code: s.newTrailerCode, name: '新挂斗（调度确认额定600公斤）', kind: '挂斗',
        ratedLoadKg: s.newRatedKg, ratingStatus: '已确认', ratingConfirmedAt: s.dispatchConfirmedAt,
        qualified: true, attachedTractorId: s.oldTractorId, swapEntryStatus: '录入失败',
        swapEntryReason: '换挂录入失败：调度已于06:50确认新挂斗额定600公斤，但换挂录入提交中断，车辆挂斗档案仍停留在旧挂斗GD-900（900公斤）',
        status: '当前挂载', createdAt: s.dispatchConfirmedAt, updatedAt: '2026-12-08T07:55:00+08:00',
      },
      {
        id: s.qualifiedVehicleId, code: s.qualifiedPlate, name: '另一辆符合资质的应急运输卡车（已核载重）',
        kind: '候选车', plate: s.qualifiedPlate, ratedLoadKg: s.qualifiedRatedKg, ratingStatus: '已核准',
        ratingConfirmedAt: '2026-11-20T10:00:00+08:00', qualified: true,
        qualificationNote: '资质符合，核准额定1200公斤，可立即接下余下300公斤', driver: '赵明',
        status: '待命，可立即承接', createdAt: '2026-11-20T10:00:00+08:00', updatedAt: at,
      },
      {
        id: s.noRatingCandidateId, code: s.noRatingPlate, name: '临时车（手机登记，暂无载重资料）',
        kind: '候选车', plate: s.noRatingPlate, ratedLoadKg: null, ratingStatus: '未录入', qualified: false,
        qualificationNote: '仅完成候选车登记，尚未核对/核准载重', driver: '',
        status: '候选登记待核载重', remark: '现场临时找来的车，只登记了车牌',
        createdAt: '2026-12-08T08:20:00+08:00', updatedAt: '2026-12-08T08:20:00+08:00',
      },
    ],
    swapRecords: [
      {
        id: 'VL-SW-001', vehicleId: s.oldTractorId, fromTrailerId: s.oldTrailerId, toTrailerId: s.newTrailerId,
        fromRatedKg: s.oldRatedKg, toRatedKg: s.newRatedKg, status: '录入失败',
        reason: '换挂录入失败：调度确认新挂斗600公斤后，录入提交时网络中断，档案未更新',
        dispatchConfirmedAt: s.dispatchConfirmedAt, createdAt: '2026-12-08T07:55:00+08:00',
      },
    ],
    weighingSlips: [
      {
        code: s.originalWeighingCode, title: '原称重联（350公斤已实装）', kind: '原称重联',
        createdAt: '2026-12-08T07:00:00+08:00', operator: '王强（库管）',
        signer: '何涛（车辆管理手机端实称签认）',
        remark: '350公斤按实际原件逐件称重并装车，装车时刻见各原件',
        items: [
          { code: 'CW-YC-20261208-01-W1', label: '防汛编织沙袋（实际原件）', weightKg: 200, weighedAt: '2026-12-08T07:05:00+08:00', loadedAt: '2026-12-08T07:12:00+08:00', loadedVehicleId: s.oldTractorId, signer: '王强', origin: '原始原件' },
          { code: 'CW-YC-20261208-01-W2', label: '应急照明与救生衣套装（实际原件）', weightKg: 150, weighedAt: '2026-12-08T07:18:00+08:00', loadedAt: '2026-12-08T07:26:00+08:00', loadedVehicleId: s.oldTractorId, signer: '王强', origin: '原始原件' },
        ],
      },
    ],
    loadingSlips: [
      {
        code: s.loadingSlipCode, originalWeighingCode: s.originalWeighingCode, vehicleId: s.oldTractorId,
        trailerId: s.newTrailerId, plannedRatedKg: s.oldRatedKg, originalTotalKg: s.pendingKg,
        confirmStatus: '确认未完成',
        remark: '临时装载联：原按旧挂斗900公斤安排续装300公斤；调度确认新挂斗600公斤后，当前剩额仅250公斤，300公斤确认未完成',
        createdAt: '2026-12-08T07:40:00+08:00',
        pieces: [
          { code: 'LS-LS-20261208-01-P300', label: '待装防汛装备（原来的300公斤）', weightKg: s.pendingKg, kind: '原待装', weighed: false, status: '待装', targetVehicleId: s.oldTractorId, createdAt: '2026-12-08T07:40:00+08:00' },
        ],
      },
    ],
    transferSlips: [],
    events: [
      { id: 'VL-EV-001', idempotencyKey: 'seed:original:CW-YC-20261208-01-W1', type: '实装发放', weighingCode: s.originalWeighingCode, pieceCode: 'CW-YC-20261208-01-W1', vehicleId: s.oldTractorId, weightKg: 200, at: '2026-12-08T07:12:00+08:00', operator: '王强', note: '原称重联原件W1已实际装车' },
      { id: 'VL-EV-002', idempotencyKey: 'seed:original:CW-YC-20261208-01-W2', type: '实装发放', weighingCode: s.originalWeighingCode, pieceCode: 'CW-YC-20261208-01-W2', vehicleId: s.oldTractorId, weightKg: 150, at: '2026-12-08T07:26:00+08:00', operator: '王强', note: '原称重联原件W2已实际装车' },
    ],
    signoffs: [
      { id: 'VL-SG-001', code: 'QS-20261208-001', weighingCode: s.originalWeighingCode, weightKg: s.loadedKg, signer: '何涛', signedAt: '2026-12-08T07:30:00+08:00', device: 'phone-local', storage: 'localStorage', note: '车辆管理手机端实称签认：350公斤与实际原件、装车时刻一致，已保存在本机' },
    ],
  }
}

// ---------------- 本机持久化 ----------------
function storageAvailable() {
  return typeof localStorage !== 'undefined'
}
export function loadState() {
  if (!storageAvailable()) return createScenarioState()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const seeded = createScenarioState()
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded))
      return seeded
    }
    const parsed = JSON.parse(raw)
    if (parsed && parsed.version === 1 && Array.isArray(parsed.assets) && Array.isArray(parsed.loadingSlips)) {
      return parsed
    }
    const fallback = createScenarioState()
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  } catch {
    return createScenarioState()
  }
}
export function saveState(state) {
  if (!storageAvailable()) return
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}
export function resetState() {
  const fresh = createScenarioState()
  saveState(fresh)
  return fresh
}

// ---------------- 查询 ----------------
export function assetById(state, id) {
  if (!id) return undefined
  return state.assets.find((a) => a.id === id || a.code === id || a.plate === id)
}
export function isIssuanceReady(asset) {
  if (!asset || asset.kind === '挂斗') return false
  if (asset.kind === '候选车') return asset.ratedLoadKg !== null && asset.ratingStatus === '已核准' && asset.qualified
  return asset.qualified !== false
}
export function governingRating(state, vehicleId) {
  const vehicle = assetById(state, vehicleId)
  if (!vehicle) return { kg: null, basis: '车辆不存在' }
  const trailer = vehicle.currentTrailerId ? assetById(state, vehicle.currentTrailerId) : undefined
  if (trailer && trailer.kind === '挂斗') {
    return { kg: trailer.ratedLoadKg, basis: `${trailer.name}（编号 ${trailer.code}）· ${trailer.ratingStatus}`, assetId: trailer.id, assetCode: trailer.code, ratingStatus: trailer.ratingStatus, confirmedAt: trailer.ratingConfirmedAt }
  }
  return { kg: vehicle.ratedLoadKg, basis: `${vehicle.name}（${vehicle.code}）· ${vehicle.ratingStatus}`, assetId: vehicle.id, assetCode: vehicle.code, ratingStatus: vehicle.ratingStatus, confirmedAt: vehicle.ratingConfirmedAt }
}
export function actualLoadedKg(state, vehicleId, options = {}) {
  return state.events.reduce((sum, e) => {
    if (e.vehicleId !== vehicleId) return sum
    if (options.slipCode && e.slipCode && e.slipCode !== options.slipCode) return sum
    if (e.type === '实装发放' || e.type === '改车移交') return sum + e.weightKg
    if (e.type === '退载') return sum - e.weightKg
    return sum
  }, 0)
}
export function reconcileOriginalWeights(state, weighingCode) {
  const slip = state.weighingSlips.find((w) => w.code === weighingCode)
  const allItems = slip ? [...slip.items].sort((a, b) => a.weighedAt.localeCompare(b.weighedAt)) : []
  const items = allItems.filter((i) => i.origin !== '拆分称重')
  const splitItems = allItems.filter((i) => i.origin === '拆分称重')
  const totalKg = items.reduce((s, i) => s + i.weightKg, 0)
  const codes = new Set(items.map((i) => i.code))
  const events = state.events.filter((e) => e.weighingCode === weighingCode && e.type === '实装发放' && (!e.pieceCode || codes.has(e.pieceCode)))
  const signoffs = state.signoffs.filter((s) => s.weighingCode === weighingCode)
  return {
    found: Boolean(slip), code: weighingCode, slip, totalKg, items, splitItems,
    loadedTotalKg: events.reduce((s, e) => s + e.weightKg, 0),
    loadingTimes: items.map((i) => i.loadedAt).filter(Boolean),
    signoffTotalKg: signoffs.reduce((s, x) => s + x.weightKg, 0),
    signoffCount: signoffs.length, signoffs,
  }
}

// ---------------- 候选车 ----------------
export function registerCandidate(prev, input) {
  const plate = String(input.plate ?? '').trim()
  if (!plate) return { ok: false, code: 'MISSING_PLATE', message: '请填写候选车车牌号', state: prev }
  if (prev.assets.some((a) => a.code === plate || a.plate === plate)) {
    return { ok: false, code: 'DUPLICATE_PLATE', message: `车牌 ${plate} 已登记，请勿重复登记`, state: prev }
  }
  const state = clone(prev)
  const at = nowIso(input.at)
  const rated = parseWeightKg(input.ratedLoadKg)
  const approved = input.ratingApproved === true && rated !== null
  const qualified = approved && input.qualified !== false
  const asset = {
    id: localId('VL-A'), code: plate, plate,
    name: `候选车 · ${input.vehicleType?.trim() || '临时运输车辆'}`, kind: '候选车',
    ratedLoadKg: approved ? rated : rated ?? null,
    ratingStatus: approved ? '已核准' : rated !== null ? '待核准' : '未录入',
    ratingConfirmedAt: approved ? at : undefined, qualified,
    qualificationNote: approved
      ? `载重已核准 ${formatKg(rated)}，资质符合，可做仓库发放接收端`
      : rated !== null ? `已申报载重 ${formatKg(rated)}，但尚未完成核准，不能发放装备`
      : '仅完成候选车登记，暂无载重资料、未核载重，不发任何装备',
    driver: input.driver?.trim() || undefined,
    remark: [input.vehicleType?.trim(), input.contact?.trim(), input.remark?.trim()].filter(Boolean).join(' / ') || undefined,
    status: approved ? '已核载重，可承接' : '候选登记待核载重',
    createdAt: at, updatedAt: at,
  }
  state.assets.push(asset)
  state.updatedAt = at
  return { ok: true, state, data: { asset }, message: approved ? `候选车 ${plate} 已登记并通过载重核对（核准 ${formatKg(rated)}）` : `候选车 ${plate} 已登记；尚未核准额定载重，暂不发放任何装备` }
}
export function approveCandidateRating(prev, vehicleId, input = {}) {
  const target = assetById(prev, vehicleId)
  if (!target) return { ok: false, code: 'ASSET_NOT_FOUND', message: `没有找到车辆 ${vehicleId}`, state: prev }
  if (target.kind === '挂斗') return { ok: false, code: 'TRAILER_NOT_CANDIDATE', message: '挂斗额定请由调度确认', state: prev }
  const state = clone(prev)
  const asset = assetById(state, target.id)
  const at = nowIso(input.at)
  const rated = parseWeightKg(input.ratedLoadKg) ?? asset.ratedLoadKg
  if (rated === null) return { ok: false, code: 'RATING_REQUIRED', message: '核准额定必须填写公斤数', state: prev }
  asset.ratedLoadKg = rated
  asset.ratingStatus = '已核准'
  asset.ratingConfirmedAt = at
  asset.qualified = input.qualified !== false
  asset.qualificationNote = `额定载重已核准 ${formatKg(rated)}${input.approver ? `（核准人 ${input.approver}）` : ''}`
  asset.status = '已核载重，可承接'
  asset.updatedAt = at
  state.updatedAt = at
  state.events.push({ id: localId('VL-EV'), idempotencyKey: `rating-approve:${asset.id}:${rated}`, type: '额定确认', vehicleId: asset.id, weightKg: rated, at, operator: input.approver, note: '候选车额定载重核准' })
  return { ok: true, state, data: { asset }, message: `${asset.code} 载重核对通过：核准额定 ${formatKg(rated)}，可承接装备` }
}

// ---------------- 核对 ----------------
export function checkBoarding(prev, input) {
  const weight = parseWeightKg(input.weightKg)
  const vehicle = assetById(prev, input.vehicleId)
  if (!vehicle) return { ok: false, allowed: false, code: 'ASSET_NOT_FOUND', message: `没有找到车辆 ${input.vehicleId}` }
  if (vehicle.kind === '挂斗') return { ok: false, allowed: false, code: 'TRAILER_AS_ENDPOINT', message: '挂斗不能作为发放接收车辆' }
  if (vehicle.kind === '候选车' && !isIssuanceReady(vehicle)) {
    const reason = vehicle.ratedLoadKg === null ? '候选车尚未登记/核准额定载重（暂无载重资料）' : `候选车额定 ${formatKg(vehicle.ratedLoadKg)} 尚未核准或资质不符`
    return { ok: false, allowed: false, code: 'CANDIDATE_RATING_NOT_APPROVED', message: `${vehicle.code} ${reason}，不能做仓库发放接收端，不发任何装备` }
  }
  if (weight === null) return { ok: false, allowed: false, code: 'BAD_WEIGHT', message: '请填写大于 0 的重量（公斤）' }
  const rating = governingRating(prev, vehicle.id)
  const loadedKg = actualLoadedKg(prev, vehicle.id)
  if (rating.kg === null) return { ok: false, allowed: false, code: 'NO_RATING_DATA', message: `${vehicle.code} 暂无载重资料，无法核对` }
  const remainingKg = rating.kg - loadedKg
  const overKg = Math.max(0, loadedKg + weight - rating.kg)
  if (weight > remainingKg) {
    return { ok: false, allowed: false, code: 'OVER_RATING', message: `载重核对不通过：${vehicle.code} 额定 ${formatKg(rating.kg)}，已实装 ${formatKg(loadedKg)}，剩额 ${formatKg(remainingKg)}，申请 ${formatKg(weight)}，超出 ${formatKg(overKg)}` }
  }
  return { ok: true, allowed: true, message: `载重核对通过：${vehicle.code} 额定 ${formatKg(rating.kg)}，已实装 ${formatKg(loadedKg)}，剩额 ${formatKg(remainingKg)}，可装 ${formatKg(weight)}` }
}

// ---------------- 待装列表 ----------------
function pieceTerminal(piece) {
  return ['已实装', '已改车', '已退载', '已取消'].includes(piece.status)
}
export function buildPendingReasons(state, slip) {
  const reasons = []
  const vehicle = assetById(state, slip.vehicleId)
  const rating = governingRating(state, slip.vehicleId)
  const swap = state.swapRecords.filter((r) => r.vehicleId === slip.vehicleId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  if (rating.kg === null) reasons.push({ code: 'NO_RATING', level: 'block', text: `暂无载重资料：${vehicle?.code ?? slip.vehicleId} 没有已核准/确认的额定载重，无法核对` })
  if (swap && swap.status === '录入失败') {
    reasons.push({ code: 'HITCH_SWAP_FAILED', level: 'block', text: `换挂录入失败：调度已确认新挂斗 ${assetById(state, swap.toTrailerId)?.code ?? ''} 额定 ${formatKg(swap.toRatedKg)}（${timeLabel(swap.dispatchConfirmedAt ?? swap.createdAt)}），但录入未成功${swap.reason ? `——${swap.reason}` : ''}；档案仍可能按旧挂斗 ${assetById(state, swap.fromTrailerId)?.code ?? ''} 的 ${formatKg(swap.fromRatedKg)} 核对` })
  } else {
    const trailer = vehicle?.currentTrailerId ? assetById(state, vehicle.currentTrailerId) : undefined
    if (trailer?.swapEntryStatus === '录入失败') reasons.push({ code: 'HITCH_SWAP_FAILED', level: 'block', text: `换挂录入失败：${trailer.code}（${formatKg(trailer.ratedLoadKg)}）档案未更新：${trailer.swapEntryReason ?? '未知'}` })
  }
  const loadedKg = actualLoadedKg(state, slip.vehicleId)
  const oldOutstanding = slip.pieces.filter((p) => !pieceTerminal(p) && (p.targetVehicleId ?? slip.vehicleId) === slip.vehicleId).reduce((s, p) => s + p.weightKg, 0)
  if (rating.kg !== null && oldOutstanding > 0) {
    const remaining = rating.kg - loadedKg
    if (oldOutstanding > remaining) reasons.push({ code: 'OVER_CURRENT_RATING', level: 'block', text: `按现在挂斗额定 ${formatKg(rating.kg)} 核对：已实装 ${formatKg(loadedKg)}，剩额仅 ${formatKg(remaining)}；原待装 ${formatKg(oldOutstanding)} 超出 ${formatKg(oldOutstanding - Math.max(0, remaining))}，不能原样继续装` })
    else reasons.push({ code: 'CAPACITY_OK', level: 'info', text: `当前挂斗额定 ${formatKg(rating.kg)}，已实装 ${formatKg(loadedKg)}，剩额 ${formatKg(remaining)}，待装 ${formatKg(oldOutstanding)} 可继续核对` })
  }
  if (slip.confirmStatus === '确认未完成') reasons.push({ code: 'CONFIRM_INCOMPLETE', level: 'warn', text: `临时装载联 ${slip.code} 的 ${formatKg(slip.originalTotalKg)} 确认未完成，需实称/改车处置` })
  if (slip.confirmStatus === '冲突') reasons.push({ code: 'CONFLICT', level: 'block', text: '两边办理发生冲突：同一装载联已有部分实装/移交，请先按恢复清单核对' })
  return reasons
}
export function buildPendingView(state, slip) {
  const vehicle = assetById(state, slip.vehicleId)
  const rating = governingRating(state, slip.vehicleId)
  const loadedKg = actualLoadedKg(state, slip.vehicleId)
  const active = slip.pieces.filter((p) => !pieceTerminal(p))
  const oldOutstandingKg = active.filter((p) => (p.targetVehicleId ?? slip.vehicleId) === slip.vehicleId).reduce((s, p) => s + p.weightKg, 0)
  const otherOutstandingKg = active.filter((p) => (p.targetVehicleId ?? slip.vehicleId) !== slip.vehicleId).reduce((s, p) => s + p.weightKg, 0)
  const outstandingKg = oldOutstandingKg + otherOutstandingKg
  const remainingKg = rating.kg === null ? null : rating.kg - loadedKg
  const overKg = rating.kg === null || remainingKg === null ? null : Math.max(0, oldOutstandingKg - Math.max(0, remainingKg))
  return { slip, code: slip.code, originalWeighingCode: slip.originalWeighingCode, vehicleId: slip.vehicleId, vehicleCode: vehicle?.code ?? slip.vehicleId, vehicleName: vehicle?.name ?? slip.vehicleId, rating, loadedKg, oldOutstandingKg, otherOutstandingKg, outstandingKg, remainingKg, overKg, reasons: buildPendingReasons(state, slip), done: slip.confirmStatus === '已完成' || outstandingKg === 0 }
}
export function listPendingLoads(state) {
  return state.loadingSlips.map((s) => buildPendingView(state, s)).filter((v) => !v.done || v.reasons.some((r) => r.level === 'block'))
}

// ---------------- 签认 ----------------
export function signWeighing(prev, input) {
  const slip = prev.weighingSlips.find((w) => w.code === input.weighingCode)
  if (!slip) return { ok: false, code: 'WEIGHING_SLIP_NOT_FOUND', message: `找不到原称重联 ${input.weighingCode}`, state: prev }
  const signer = String(input.signer ?? '').trim()
  if (!signer) return { ok: false, code: 'SIGNER_REQUIRED', message: '请填写实称签认人', state: prev }
  let weight = parseWeightKg(input.weightKg)
  if (weight === null && input.itemCode) weight = slip.items.find((i) => i.code === input.itemCode)?.weightKg ?? null
  if (weight === null && input.pieceCode) {
    for (const loading of prev.loadingSlips) {
      const piece = loading.pieces.find((p) => p.code === input.pieceCode)
      if (piece) { weight = piece.weightKg; break }
    }
  }
  if (weight === null) weight = slip.items.reduce((s, i) => s + i.weightKg, 0)
  const state = clone(prev)
  const at = nowIso(input.at)
  const signoff = { id: localId('VL-SG'), code: seqCode('QS', state.signoffs, at), weighingCode: input.weighingCode, pieceCode: input.pieceCode, itemCode: input.itemCode, weightKg: weight, signer, signedAt: at, device: input.device ?? 'phone-local', storage: input.storage ?? 'localStorage', note: input.note ?? '实称签认已保存在本机，与原称重联关联' }
  state.signoffs.push(signoff)
  state.events.push({ id: localId('VL-EV'), idempotencyKey: `signoff:${signoff.weighingCode}:${signoff.pieceCode ?? signoff.itemCode ?? 'slip'}:${signoff.code}`, type: '签认', weighingCode: input.weighingCode, pieceCode: input.pieceCode ?? input.itemCode, vehicleId: state.loadingSlips.find((s) => s.originalWeighingCode === input.weighingCode)?.vehicleId ?? '', weightKg: weight, at, operator: signer, note: `实称签认 ${signoff.code}` })
  state.updatedAt = at
  return { ok: true, state, data: { signoff }, message: `实称签认 ${signoff.code} 已生成（${formatKg(weight)}，签认人 ${signer}），已保存到本机` }
}

// ---------------- 拆分 ----------------
function findReadyAlternative(state, excludeId) {
  return state.assets.filter((a) => a.id !== excludeId && isIssuanceReady(a)).sort((a, b) => (b.ratedLoadKg ?? 0) - (a.ratedLoadKg ?? 0))[0]
}
export function proposeSplit(prev, slipCode) {
  const slip = prev.loadingSlips.find((s) => s.code === slipCode)
  if (!slip) return { ok: false, message: `找不到临时装载联 ${slipCode}`, pieces: [], alreadySplit: false }
  const existingSplit = slip.pieces.some((p) => p.kind === '拆分已称重件')
  const parent = slip.pieces.find((p) => p.kind === '原待装') ?? slip.pieces[0]
  const parentWeight = parent?.weightKg ?? slip.originalTotalKg
  const rating = governingRating(prev, slip.vehicleId)
  const loadedKg = actualLoadedKg(prev, slip.vehicleId)
  const remaining = rating.kg === null ? null : rating.kg - loadedKg
  if (existingSplit) return { ok: true, message: '该装载联已经拆分，请勿重复拆分', alreadySplit: true, parentWeightKg: parentWeight, currentRatedKg: rating.kg, loadedKg, remainingKg: remaining, pieces: slip.pieces.map((p) => ({ weightKg: p.weightKg, targetVehicleId: p.targetVehicleId ?? slip.vehicleId, targetCode: assetById(prev, p.targetVehicleId ?? slip.vehicleId)?.code ?? slip.vehicleId, label: p.label, fits: true })) }
  if (remaining === null || rating.kg === null) return { ok: false, message: '当前挂斗暂无确认额定，无法测算拆分剩额', pieces: [], alreadySplit: false, parentWeightKg: parentWeight, currentRatedKg: null, loadedKg, remainingKg: null }
  const pieces = []
  const fitWeight = Math.min(parentWeight, Math.max(0, remaining))
  if (fitWeight > 0) pieces.push({ weightKg: fitWeight, targetVehicleId: slip.vehicleId, targetCode: assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId, label: `先装旧车至当前挂斗剩额（额定${rating.kg}−已实装${loadedKg}=${remaining}）`, fits: true })
  const rest = parentWeight - fitWeight
  if (rest > 0) {
    const alt = findReadyAlternative(prev, slip.vehicleId)
    pieces.push({ weightKg: rest, targetVehicleId: alt?.id ?? '', targetCode: alt?.code ?? '待指定合格车', label: alt ? `余下 ${rest} 由已核准合格车 ${alt.code} 承接` : `余下 ${rest} 需要另一辆已核载重合格车`, fits: Boolean(alt && rest <= (alt.ratedLoadKg ?? 0)) })
  }
  return { ok: true, message: rest > 0 ? `建议拆为 ${fitWeight}（旧车先装）+ ${rest}（另一合格车接余），合计 ${parentWeight}` : '当前剩额足以装下全部，无需改车拆分', slipCode, parentWeightKg: parentWeight, currentRatedKg: rating.kg, loadedKg, remainingKg: remaining, pieces, alreadySplit: false }
}
export function splitPendingLoad(prev, input) {
  const slip0 = prev.loadingSlips.find((s) => s.code === input.slipCode)
  if (!slip0) return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  if (slip0.pieces.some((p) => p.kind === '拆分已称重件')) return { ok: true, duplicated: true, message: '已完成拆分，沿用原已称重件，不重复拆分/扣量', state: prev, data: { pieces: slip0.pieces.filter((p) => p.kind === '拆分已称重件') } }
  const parent = slip0.pieces.find((p) => p.kind === '原待装') ?? slip0.pieces[0]
  if (!parent) return { ok: false, code: 'NO_PARENT_PIECE', message: '没有可拆分的原待装件', state: prev }
  const parsed = input.pieces.map((p) => ({ ...p, weight: parseWeightKg(p.weightKg) }))
  if (!parsed.length || parsed.some((p) => p.weight === null)) return { ok: false, code: 'BAD_SPLIT_WEIGHT', message: '拆分件重量必须是大于 0 的公斤数', state: prev }
  const total = parsed.reduce((s, p) => s + p.weight, 0)
  if (total !== parent.weightKg) return { ok: false, code: 'SPLIT_SUM_MISMATCH', message: `拆分合计 ${total} 与原待装 ${parent.weightKg} 不一致`, state: prev }
  const state = clone(prev)
  const at = nowIso(input.at)
  const tentative = new Map()
  for (const p of parsed) {
    const targetId = p.targetVehicleId ?? slip0.vehicleId
    const target = assetById(state, targetId)
    if (!target) return { ok: false, code: 'TARGET_NOT_FOUND', message: `目标车 ${targetId} 不存在`, state: prev }
    if (target.kind === '候选车' && !isIssuanceReady(target)) return { ok: false, code: 'CANDIDATE_RATING_NOT_APPROVED', message: `不能交给未核准载重的候选车 ${target.code}`, state: prev }
    const rating = governingRating(state, target.id)
    if (rating.kg === null) return { ok: false, code: 'NO_RATING_DATA', message: `目标车 ${target.code} 暂无额定`, state: prev }
    const already = actualLoadedKg(state, target.id) + (tentative.get(target.id) ?? 0)
    if (already + p.weight > rating.kg) return { ok: false, code: 'SPLIT_OVER_CAPACITY', message: `${p.weight} 交给 ${target.code} 后超过额定 ${rating.kg}`, state: prev }
    tentative.set(target.id, (tentative.get(target.id) ?? 0) + p.weight)
  }
  const slip = state.loadingSlips.find((s) => s.code === input.slipCode)
  const weighing = state.weighingSlips.find((w) => w.code === slip.originalWeighingCode)
  const newPieces = []
  parsed.forEach((p, index) => {
    const weight = p.weight
    const seq = String(index + 1).padStart(2, '0')
    const weighCode = `${slip.originalWeighingCode}-S${seq}`
    const pieceCode = `${slip.code}-P${weight}`
    const weighedAt = nowIso(p.weighedAt ?? at)
    const signer = p.signer?.trim() || input.operator?.trim() || '库管'
    const item = { code: weighCode, label: p.label?.trim() || `拆分已称重件 ${weight} 公斤`, weightKg: weight, weighedAt, signer, origin: '拆分称重', parentWeighingCode: slip.originalWeighingCode }
    if (weighing) weighing.items.push(item)
    newPieces.push({ code: pieceCode, label: item.label, weightKg: weight, kind: '拆分已称重件', weighed: true, weighItemCode: weighCode, weighedAt, signer, targetVehicleId: p.targetVehicleId ?? slip.vehicleId, status: '已称重待发', createdAt: at, updatedAt: at })
    state.events.push({ id: localId('VL-EV'), idempotencyKey: `split:${slip.code}:${pieceCode}`, type: '拆分登记', slipCode: slip.code, weighingCode: slip.originalWeighingCode, pieceCode, vehicleId: p.targetVehicleId ?? slip.vehicleId, weightKg: weight, at, operator: input.operator ?? '库管', note: `拆分出已称重件 ${weight} 公斤（${weighCode}）` })
  })
  slip.pieces = newPieces
  slip.confirmStatus = '待核对'
  slip.updatedAt = at
  state.updatedAt = at
  return { ok: true, state, data: { pieces: newPieces }, message: `已按库管批准拆分 ${parent.weightKg} 公斤为 ${newPieces.map((p) => `${p.weightKg}（${assetById(state, p.targetVehicleId)?.code}）`).join(' + ')}，各件均已实称` }
}

// ---------------- 发放 ----------------
export function attemptIssue(prev, input) {
  const slip = prev.loadingSlips.find((s) => s.code === input.slipCode)
  if (!slip) return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  let piece
  if (input.pieceCode) {
    piece = slip.pieces.find((p) => p.code === input.pieceCode)
    if (!piece) return { ok: false, code: 'PIECE_NOT_FOUND', message: `没有件 ${input.pieceCode}`, state: prev }
  } else if (slip.pieces.length === 1) piece = slip.pieces[0]
  else return { ok: false, code: 'PIECE_REQUIRED', message: '多个件，请指定件号', state: prev }
  const targetId = input.vehicleId || piece.targetVehicleId || slip.vehicleId
  const key = input.idempotencyKey || `issue:${slip.code}:${piece.code}:${targetId}`
  const priorEvent = prev.events.find((e) => e.idempotencyKey === key && e.type === '实装发放')
  if (priorEvent) return { ok: true, duplicated: true, message: `该件已发放过（台账 ${priorEvent.id}），重复打开不重复扣减`, state: prev, data: { event: priorEvent, piece } }
  if (piece.status === '已实装' || piece.issuedEventId) {
    const event = prev.events.find((e) => e.id === piece.issuedEventId)
    return { ok: true, duplicated: true, message: `件 ${piece.code} 已实装到 ${assetById(prev, piece.targetVehicleId ?? targetId)?.code ?? targetId}，本次未多扣`, state: prev, data: { event: event ?? {}, piece } }
  }
  if (piece.status === '已改车') return { ok: false, code: 'PIECE_TRANSFERRED', message: `件 ${piece.code} 已随改装联 ${piece.transferSlipCode} 改车，不能再发放`, state: prev }
  if (['已退载', '已取消'].includes(piece.status)) return { ok: false, code: 'PIECE_TERMINAL', message: `件状态为「${piece.status}」，不能发放`, state: prev }
  if (!piece.weighed || !piece.weighItemCode) return { ok: false, code: 'NOT_WEIGHED', message: `原待装 ${piece.weightKg} 公斤尚未实称：请先拆分 250+50 或开改装联整单改车，不能凭计划量发放`, state: prev }
  const requested = input.weightKg === undefined ? piece.weightKg : parseWeightKg(input.weightKg)
  if (requested === null) return { ok: false, code: 'BAD_WEIGHT', message: '发放重量无效', state: prev }
  if (requested !== piece.weightKg) return { ok: false, code: 'WEIGHT_MISMATCH', message: `实发 ${requested} 与实称件 ${piece.weighItemCode} 的 ${piece.weightKg} 不一致`, state: prev }
  const board = checkBoarding(prev, { vehicleId: targetId, weightKg: requested })
  if (!board.ok || !board.allowed) return { ok: false, code: board.code ?? 'BOARDING_DENIED', message: board.message, state: prev }
  const state = clone(prev)
  const at = nowIso(input.at)
  const event = { id: localId('VL-EV'), idempotencyKey: key, type: '实装发放', slipCode: slip.code, weighingCode: slip.originalWeighingCode, pieceCode: piece.code, vehicleId: targetId, weightKg: requested, at, operator: input.operator, note: input.note ?? `凭临时装载联 ${slip.code} 实际发放` }
  state.events.push(event)
  const targetPiece = state.loadingSlips.find((s) => s.code === slip.code).pieces.find((p) => p.code === piece.code)
  targetPiece.status = '已实装'
  targetPiece.issuedEventId = event.id
  targetPiece.targetVehicleId = targetId
  targetPiece.updatedAt = at
  const targetSlip = state.loadingSlips.find((s) => s.code === slip.code)
  targetSlip.confirmStatus = targetSlip.pieces.every((p) => pieceTerminal(p)) ? '已完成' : '处理中'
  targetSlip.updatedAt = at
  state.updatedAt = at
  return { ok: true, state, data: { event, piece: targetPiece }, message: `已凭 ${slip.code} 向 ${assetById(state, targetId)?.code ?? targetId} 实际发放 ${formatKg(requested)}；该车现实装 ${formatKg(actualLoadedKg(state, targetId))}` }
}

// ---------------- 预检 / 改车 ----------------
export function preflightInvocation(prev, slipCode) {
  const slip = prev.loadingSlips.find((s) => s.code === slipCode)
  if (!slip) return { ok: false, slipCode, message: `找不到临时装载联 ${slipCode}` }
  const view = buildPendingView(prev, slip)
  const recon = reconcileOriginalWeights(prev, slip.originalWeighingCode)
  const loadedKg = actualLoadedKg(prev, slip.vehicleId)
  const alternative = findReadyAlternative(prev, slip.vehicleId)
  const headline = `先核实际装载：原称重联 ${slip.originalWeighingCode} 的 ${formatKg(recon.totalKg)} 已按原件与装车时刻实装对账；旧车 ${assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId} 当前实装 ${formatKg(loadedKg)}，按现在挂斗${view.rating.kg === null ? '（暂无额定）' : `额定 ${formatKg(view.rating.kg)}`}剩额 ${view.remainingKg === null ? '未知' : formatKg(view.remainingKg)}；本联原待装 ${formatKg(slip.originalTotalKg)}。${view.overKg !== null && view.overKg > 0 ? `超出 ${formatKg(view.overKg)}：可拆分 250+50，或开改装联整单改给合格车${alternative ? ` ${alternative.code}` : ''}。` : '容量可继续核对发放。'}`
  return { ok: true, slipCode, originalWeighingCode: slip.originalWeighingCode, actualLoadedKg: loadedKg, originalReconciliation: recon, rating: view.rating, remainingKg: view.remainingKg, view, reasons: view.reasons, readyAlternative: alternative, message: headline }
}
function duplicateChange(prev, transfer, message) {
  return { ok: true, duplicated: true, message, state: prev, data: { transfer, events: prev.events.filter((e) => e.transferSlipCode === transfer.code) } }
}
export function submitVehicleChange(prev, input) {
  const slip = prev.loadingSlips.find((s) => s.code === input.slipCode)
  if (!slip) return { ok: false, code: 'SLIP_NOT_FOUND', message: `找不到临时装载联 ${input.slipCode}`, state: prev }
  const target = assetById(prev, input.toVehicleId)
  if (!target) return { ok: false, code: 'TARGET_NOT_FOUND', message: `改车目标 ${input.toVehicleId} 不存在`, state: prev }
  if (target.kind === '挂斗') return { ok: false, code: 'TRAILER_AS_ENDPOINT', message: '挂斗不能作为接收端', state: prev }
  if (target.kind === '候选车' && !isIssuanceReady(target)) {
    const reason = target.ratedLoadKg === null ? '暂无载重资料、未核额定' : '额定未核准或资质不符'
    return { ok: false, code: 'CANDIDATE_RATING_NOT_APPROVED', message: `候选车 ${target.code} ${reason}，不能做发放接收端；只登记未核载重不发任何装备，改装联不予开具`, state: prev }
  }
  const at = nowIso(input.at)
  const requestedWeight = input.weightKg === undefined ? null : parseWeightKg(input.weightKg)
  if (requestedWeight !== null && requestedWeight <= 0) return { ok: false, code: 'BAD_WEIGHT', message: '改车重量必须大于 0', state: prev }
  if (requestedWeight !== null) {
    const priorSame = prev.transferSlips.find((t) => t.loadingSlipCode === slip.code && t.status === '已完成' && t.toVehicleId === target.id && t.weightKg === requestedWeight)
    if (priorSame) return duplicateChange(prev, priorSame, `同一改装联重复提交，沿用 ${priorSame.code}，未重复移交 ${requestedWeight} 公斤`)
  }
  const wholeOriginal = requestedWeight !== null && requestedWeight === slip.originalTotalKg
  let selected
  if (input.pieceCodes) {
    selected = slip.pieces.filter((p) => input.pieceCodes.includes(p.code))
    if (selected.length !== input.pieceCodes.length) return { ok: false, code: 'PIECE_NOT_FOUND', message: '部分件号不在装载联上', state: prev }
  } else {
    selected = slip.pieces.filter((p) => !pieceTerminal(p))
    if (wholeOriginal) for (const p of slip.pieces.filter((x) => x.status === '已退载')) if (!selected.includes(p)) selected.push(p)
  }
  const stillOnOldKg = slip.pieces.filter((p) => p.status === '已实装' && (p.targetVehicleId ?? slip.vehicleId) === slip.vehicleId).reduce((s, p) => s + p.weightKg, 0)
  if (wholeOriginal && stillOnOldKg > 0) {
    const oldCurrentLoaded = actualLoadedKg(prev, slip.vehicleId)
    return { ok: false, conflict: true, code: 'CONFLICT_PART_ALREADY_LOADED', message: `办理冲突：原 ${slip.originalTotalKg} 中已有 ${stillOnOldKg} 公斤实际装到旧车 ${assetById(prev, slip.vehicleId)?.code ?? slip.vehicleId}（记录可对账），不能整单改装给 ${target.code}。请先退载 ${stillOnOldKg}（旧车回到约 ${formatKg(oldCurrentLoaded - stillOnOldKg)}）再整单改车，或只改剩余部分。`, state: prev }
  }
  let moveWeight = selected.reduce((s, p) => s + p.weightKg, 0)
  if (requestedWeight !== null && requestedWeight !== moveWeight) return { ok: false, code: 'CHANGE_WEIGHT_MISMATCH', message: `申请改车 ${requestedWeight} 与当前可改件合计 ${moveWeight} 不一致，请按恢复清单选择件`, state: prev }
  if (moveWeight <= 0) {
    const existing = prev.transferSlips.filter((t) => t.loadingSlipCode === slip.code && t.status === '已完成').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (existing) return duplicateChange(prev, existing, `改车已办结（${existing.code}），重复打开不多扣`)
    return { ok: false, code: 'NOTHING_TO_CHANGE', message: '没有待改车的件', state: prev }
  }
  const board = checkBoarding(prev, { vehicleId: target.id, weightKg: moveWeight })
  if (!board.ok || !board.allowed) return { ok: false, code: board.code ?? 'BOARDING_DENIED', message: board.message, state: prev }
  const state = clone(prev)
  const pieceCodes = selected.map((p) => p.code)
  const signature = input.idempotencyKey || `change:${slip.code}:${target.id}:${moveWeight}:${[...pieceCodes].sort().join('|')}`
  const transfer = { code: seqCode('ZG', state.transferSlips, at), originalWeighingCode: slip.originalWeighingCode, loadingSlipCode: slip.code, fromVehicleId: slip.vehicleId, toVehicleId: target.id, pieceCodes, weightKg: moveWeight, reason: input.reason?.trim() || `开具改装联，将 ${moveWeight} 公斤改由 ${target.code} 承接`, operator: input.operator, createdAt: at, status: '已完成', eventIds: [] }
  state.transferSlips.push(transfer)
  const events = []
  for (const piece of selected) {
    const event = { id: localId('VL-EV'), idempotencyKey: `${signature}:${piece.code}`, type: '改车移交', slipCode: slip.code, weighingCode: slip.originalWeighingCode, transferSlipCode: transfer.code, pieceCode: piece.code, vehicleId: target.id, weightKg: piece.weightKg, at, operator: input.operator, note: `改装联 ${transfer.code} 改车移交 ${piece.weightKg} 公斤 → ${target.code}` }
    state.events.push(event)
    events.push(event)
    transfer.eventIds.push(event.id)
    const tp = state.loadingSlips.find((s) => s.code === slip.code).pieces.find((p) => p.code === piece.code)
    tp.status = '已改车'
    tp.transferSlipCode = transfer.code
    tp.targetVehicleId = target.id
    tp.updatedAt = at
  }
  const targetSlip = state.loadingSlips.find((s) => s.code === slip.code)
  targetSlip.confirmStatus = targetSlip.pieces.every((p) => pieceTerminal(p)) ? '已完成' : '处理中'
  targetSlip.updatedAt = at
  state.updatedAt = at
  return { ok: true, state, data: { transfer, events }, message: `改装联 ${transfer.code} 已完成改车：${moveWeight} 公斤移交 ${target.code}；旧车 350 原实装记录不变、可对账` }
}

// ---------------- 退载 / 恢复 / 对账 ----------------
export function returnLoad(prev, input) {
  const vehicle = assetById(prev, input.vehicleId)
  if (!vehicle) return { ok: false, code: 'ASSET_NOT_FOUND', message: `没有车辆 ${input.vehicleId}`, state: prev }
  const weight = parseWeightKg(input.weightKg)
  if (weight === null) return { ok: false, code: 'BAD_WEIGHT', message: '退载重量无效', state: prev }
  const loaded = actualLoadedKg(prev, vehicle.id, input.slipCode ? { slipCode: input.slipCode } : {})
  if (weight > loaded) return { ok: false, code: 'RETURN_EXCEEDS_LOADED', message: `退载 ${formatKg(weight)} 超过在载 ${formatKg(loaded)}`, state: prev }
  const key = input.idempotencyKey || `return:${input.slipCode ?? '*'}:${input.pieceCode ?? vehicle.id}:${weight}`
  if (prev.events.some((e) => e.idempotencyKey === key && e.type === '退载')) return { ok: true, duplicated: true, message: '退载已办理，未重复扣减', state: prev }
  const state = clone(prev)
  const at = nowIso(input.at)
  const event = { id: localId('VL-EV'), idempotencyKey: key, type: '退载', slipCode: input.slipCode, pieceCode: input.pieceCode, weighingCode: state.loadingSlips.find((s) => s.code === input.slipCode)?.originalWeighingCode, vehicleId: vehicle.id, weightKg: weight, at, operator: input.operator, note: `退载：${input.reason}` }
  state.events.push(event)
  if (input.pieceCode && input.slipCode) {
    const slip = state.loadingSlips.find((s) => s.code === input.slipCode)
    const piece = slip?.pieces.find((p) => p.code === input.pieceCode)
    if (piece) { piece.status = '已退载'; piece.updatedAt = at; slip.confirmStatus = '冲突' }
  }
  state.updatedAt = at
  return { ok: true, state, data: { event }, message: `已为 ${vehicle.code} 退载 ${formatKg(weight)}；现实际在载 ${formatKg(actualLoadedKg(state, vehicle.id))}` }
}
export function recoveryPlan(prev, slipCode) {
  const slips = slipCode ? prev.loadingSlips.filter((s) => s.code === slipCode) : prev.loadingSlips
  const items = []
  const warnings = []
  for (const slip of slips) {
    for (const piece of slip.pieces) {
      const targetId = piece.targetVehicleId ?? slip.vehicleId
      const target = assetById(prev, targetId)
      if (['已实装', '已改车', '已取消'].includes(piece.status)) {
        items.push({ slipCode: slip.code, pieceCode: piece.code, label: piece.label, weightKg: piece.weightKg, status: piece.status, action: null, targetCode: target?.code, reason: piece.status === '已改车' ? `已随改装联 ${piece.transferSlipCode} 改车，可对账` : `已实装到 ${target?.code ?? targetId}，与实称相符` })
        continue
      }
      if (piece.status === '已退载') { items.push({ slipCode: slip.code, pieceCode: piece.code, label: piece.label, weightKg: piece.weightKg, status: '已退载', action: null, targetCode: target?.code, reason: '已退载，等待重新称重或改车' }); continue }
      if (piece.status === '已称重待发') {
        const other = targetId !== slip.vehicleId
        items.push({ slipCode: slip.code, pieceCode: piece.code, label: piece.label, weightKg: piece.weightKg, status: piece.status, action: other ? '改车' : '发放', targetCode: target?.code, reason: other ? `已实称 ${piece.weightKg}，指定 ${target?.code ?? targetId} 承接但未完成，重开后继续改车/发放` : `已实称 ${piece.weightKg}，可凭联发放到 ${target?.code ?? targetId}` })
        continue
      }
      const view = buildPendingView(prev, slip)
      const over = view.overKg ?? 0
      items.push({ slipCode: slip.code, pieceCode: piece.code, label: piece.label, weightKg: piece.weightKg, status: '待装', action: over > 0 ? '改车' : '核对', targetCode: view.vehicleCode, reason: over > 0 ? `未实称；旧车剩额 ${view.remainingKg ?? '未知'}，超出 ${over}：需拆分 250+50 或改装联整单改车` : '未实称；容量可核对，先签认再发放' })
    }
    for (const vehicle of prev.assets.filter((a) => a.kind !== '挂斗')) {
      const rating = governingRating(prev, vehicle.id)
      const loaded = actualLoadedKg(prev, vehicle.id)
      if (rating.kg !== null && loaded > rating.kg) {
        const excess = loaded - rating.kg
        warnings.push(`${vehicle.code} 实际在载 ${formatKg(loaded)} 超过额定 ${formatKg(rating.kg)}，需退载 ${formatKg(excess)}`)
        items.push({ slipCode: slip.code, pieceCode: `*RATING-EXCESS:${vehicle.id}`, label: `${vehicle.code} 额定超额部分`, weightKg: excess, status: '额定超额', action: '退载', targetCode: vehicle.code, reason: '实装与现在额定不符，必须退载' })
      }
    }
  }
  const summary = { done: 0, change: 0, return: 0, issue: 0, check: 0 }
  for (const item of items) {
    if (item.action === null) summary.done++
    else if (item.action === '改车') summary.change++
    else if (item.action === '退载') summary.return++
    else if (item.action === '发放') summary.issue++
    else if (item.action === '核对') summary.check++
  }
  return { generatedAt: new Date().toISOString(), items, summary, warnings }
}
export function reopenSlip(prev, slipCode) {
  const slip = prev.loadingSlips.find((s) => s.code === slipCode)
  if (!slip) return null
  return { slip: buildPendingView(prev, slip), preflight: preflightInvocation(prev, slipCode), recovery: recoveryPlan(prev, slipCode) }
}
export function reconcileLedger(prev) {
  const recon = reconcileOriginalWeights(prev, SCENARIO_IDS.originalWeighingCode)
  const slips = prev.loadingSlips.map((slip) => {
    const byStatus = {}
    for (const p of slip.pieces) byStatus[p.status] = (byStatus[p.status] ?? 0) + p.weightKg
    const pieceWeightTotal = slip.pieces.reduce((s, p) => s + p.weightKg, 0)
    return { slipCode: slip.code, originalTotalKg: slip.originalTotalKg, pieceWeightTotalKg: pieceWeightTotal, balanced: pieceWeightTotal === slip.originalTotalKg, byStatus, issuedKg: prev.events.filter((e) => e.slipCode === slip.code && e.type === '实装发放').reduce((s, e) => s + e.weightKg, 0), transferredKg: prev.events.filter((e) => e.slipCode === slip.code && e.type === '改车移交').reduce((s, e) => s + e.weightKg, 0), returnedKg: prev.events.filter((e) => e.slipCode === slip.code && e.type === '退载').reduce((s, e) => s + e.weightKg, 0) }
  })
  return { originalLoadedKg: recon.loadedTotalKg, slips, signoffCount: prev.signoffs.length, eventCount: prev.events.length, balanced: slips.every((x) => x.balanced) }
}
export function vehicleLoadSnapshot(prev) {
  const candidates = prev.assets.filter((a) => a.kind === '候选车')
  const ready = candidates.filter((a) => isIssuanceReady(a))
  const pending = listPendingLoads(prev)
  return { candidateCount: candidates.length, readyCandidateCount: ready.length, unratedCandidateCount: candidates.length - ready.length, pendingSlipCount: pending.length, pendingKg: pending.reduce((s, v) => s + v.outstandingKg, 0), oldVehicleLoadedKg: actualLoadedKg(prev, SCENARIO_IDS.oldTractorId), signoffCount: prev.signoffs.length, transferCount: prev.transferSlips.length, eventCount: prev.events.length, balanced: reconcileLedger(prev).balanced }
}
