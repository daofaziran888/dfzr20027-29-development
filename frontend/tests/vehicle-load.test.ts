/**
 * 车辆管理 · 临时车无载重资料 / 装载核对 / 装载联 / 改装联 关键业务测试。
 * 全部直接驱动 src/domain/vehicle-load 纯函数，使用题目给定的 900/600/350/300/250/50 剧本。
 */
import { describe, expect, it } from 'vitest'
import * as vl from '../src/domain/vehicle-load'

const IDS = vl.SCENARIO_IDS

function fresh(): vl.VehicleLoadState {
  return vl.createScenarioState()
}

describe('剧本初始数据：旧挂斗900 / 新挂斗600 / 350已实装 / 300待装', () => {
  it('当前适用额定按调度确认的新挂斗600公斤', () => {
    const state = fresh()
    const rating = vl.governingRating(state, IDS.oldTractorId)
    expect(rating.kg).toBe(600)
    expect(rating.assetCode).toBe('GD-600')
  })

  it('350公斤已实装按原称重联原件与装车时刻可对账', () => {
    const state = fresh()
    const recon = vl.reconcileOriginalWeights(state, IDS.originalWeighingCode)
    expect(recon.found).toBe(true)
    expect(recon.totalKg).toBe(350)
    expect(recon.loadedTotalKg).toBe(350)
    expect(recon.items.map((i) => i.weightKg).sort((a, b) => a - b)).toEqual([150, 200])
    expect(recon.items.every((i) => Boolean(i.loadedAt) && Boolean(i.loadedVehicleId))).toBe(true)
    expect(vl.actualLoadedKg(state, IDS.oldTractorId)).toBe(350)
    expect(recon.signoffTotalKg).toBe(350)
  })

  it('待装列表说明换挂失败、超额50与确认未完成，并给出剩额250', () => {
    const state = fresh()
    const views = vl.listPendingLoads(state)
    expect(views).toHaveLength(1)
    const view = views[0]
    expect(view.code).toBe(IDS.loadingSlipCode)
    expect(view.loadedKg).toBe(350)
    expect(view.rating.kg).toBe(600)
    expect(view.remainingKg).toBe(250)
    expect(view.oldOutstandingKg).toBe(300)
    expect(view.overKg).toBe(50)
    const text = view.reasons.map((r) => r.text).join('｜')
    expect(text).toContain('换挂录入失败')
    expect(text).toContain('600')
    expect(text).toContain('900')
    expect(text).toContain('超出 50')
    expect(text).toContain('确认未完成')
  })
})

describe('候选车登记与载重核准', () => {
  it('只登记候选车、未核载重时不能做发放接收端，任何装备都不发', () => {
    const registered = vl.registerCandidate(fresh(), { plate: '临T-777', vehicleType: '临时货车' })
    expect(registered.ok).toBe(true)
    const state = registered.state
    const candidate = registered.data!.asset
    expect(candidate.ratedLoadKg).toBeNull()
    expect(vl.isIssuanceReady(candidate)).toBe(false)

    const board = vl.checkBoarding(state, { vehicleId: candidate.id, weightKg: 10 })
    expect(board.allowed).toBe(false)
    expect(board.code).toBe('CANDIDATE_RATING_NOT_APPROVED')
    expect(board.message).toContain('不能做仓库发放接收端')

    // 未核候选作为拆分件接收端被拒，且不产生任何新台账
    const eventsBefore = state.events.length
    const split = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId, signer: '库管' },
        { weightKg: 50, targetVehicleId: candidate.id, signer: '库管' },
      ],
    })
    expect(split.ok).toBe(false)
    expect(split.code).toBe('CANDIDATE_RATING_NOT_APPROVED')
    expect(split.state.events.length).toBe(eventsBefore)

    // 直接对未核候选提交整单改车同样被拒：不开改装联、不落移交
    const change = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: candidate.id,
      weightKg: 300,
    })
    expect(change.ok).toBe(false)
    expect(change.code).toBe('CANDIDATE_RATING_NOT_APPROVED')
    expect(change.state.transferSlips).toHaveLength(0)
    expect(change.state.events.filter((e) => e.type === '改车移交')).toHaveLength(0)
  })

  it('登记时直接带核准额定与资质的候选车可立即接收', () => {
    const state = fresh()
    const result = vl.registerCandidate(state, {
      plate: '临T-888',
      ratedLoadKg: 800,
      ratingApproved: true,
      qualified: true,
    })
    expect(result.ok).toBe(true)
    const candidate = result.data!.asset
    expect(vl.isIssuanceReady(candidate)).toBe(true)
    const board = vl.checkBoarding(result.state, { vehicleId: candidate.id, weightKg: 300 })
    expect(board.allowed).toBe(true)
  })

  it('未核准的剧本候选车经核载重后才能成为接收端', () => {
    const state = fresh()
    expect(vl.isIssuanceReady(vl.assetById(state, IDS.noRatingCandidateId))).toBe(false)
    const approved = vl.approveCandidateRating(state, IDS.noRatingCandidateId, {
      ratedLoadKg: 1000,
      approver: '刘建国',
    })
    expect(approved.ok).toBe(true)
    expect(vl.isIssuanceReady(approved.data!.asset)).toBe(true)
    expect(vl.checkBoarding(approved.state, { vehicleId: IDS.noRatingCandidateId, weightKg: 900 }).allowed).toBe(true)
  })

  it('已符合资质的另一辆车可以立即接下300', () => {
    const state = fresh()
    const candidate = vl.assetById(state, IDS.qualifiedVehicleId)!
    expect(vl.isIssuanceReady(candidate)).toBe(true)
    const board = vl.checkBoarding(state, { vehicleId: IDS.qualifiedVehicleId, weightKg: 300 })
    expect(board.allowed).toBe(true)
    expect(board.capacity?.remainingKg).toBe(1200)
  })
})

describe('方案一：拆分 250 先装旧车 + 50 另一车接余', () => {
  function split250_50(state: vl.VehicleLoadState = fresh()) {
    const proposal = vl.proposeSplit(state, IDS.loadingSlipCode)
    expect(proposal.ok).toBe(true)
    expect(proposal.pieces.map((p) => p.weightKg)).toEqual([250, 50])
    expect(proposal.pieces[0].targetVehicleId).toBe(IDS.oldTractorId)
    expect(proposal.pieces[1].targetVehicleId).toBe(IDS.qualifiedVehicleId)
    const split = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: proposal.pieces.map((p) => ({
        weightKg: p.weightKg,
        targetVehicleId: p.targetVehicleId,
        signer: '王强（库管）',
      })),
      operator: '王强',
    })
    expect(split.ok).toBe(true)
    return { proposal, split, state: split.state }
  }

  it('拆分合计必须等于原300，且每件成为已实称件', () => {
    const state = fresh()
    const bad = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [{ weightKg: 240, targetVehicleId: IDS.oldTractorId }, { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId }],
    })
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('SPLIT_SUM_MISMATCH')

    const { split } = split250_50()
    expect(split.data!.pieces).toHaveLength(2)
    expect(split.data!.pieces.every((p) => p.weighed && p.weighItemCode)).toBe(true)
    const weighing = split.state.weighingSlips[0]
    expect(weighing.items.filter((i) => i.origin === '拆分称重').reduce((s, i) => s + i.weightKg, 0)).toBe(300)
  })

  it('先实际发放250到旧车：旧车达到600满额，再装1公斤被拒', () => {
    const { state } = split250_50()
    const piece250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    const issue = vl.attemptIssue(state, {
      slipCode: IDS.loadingSlipCode,
      pieceCode: piece250.code,
      vehicleId: IDS.oldTractorId,
      operator: '何涛',
    })
    expect(issue.ok).toBe(true)
    expect(vl.actualLoadedKg(issue.state, IDS.oldTractorId)).toBe(600)
    const extra = vl.checkBoarding(issue.state, { vehicleId: IDS.oldTractorId, weightKg: 1 })
    expect(extra.allowed).toBe(false)
    expect(extra.code).toBe('OVER_RATING')
  })

  it('重复打开同一装载联/重复发放250不多扣一份', () => {
    const { state } = split250_50()
    const piece250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    const first = vl.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: piece250.code, vehicleId: IDS.oldTractorId })
    expect(first.ok).toBe(true)
    const afterFirst = first.state
    const eventsAfterFirst = afterFirst.events.filter((e) => e.type === '实装发放').length

    // 同一参数再来一次（模拟重复打开联后再次点发放）
    const second = vl.attemptIssue(afterFirst, { slipCode: IDS.loadingSlipCode, pieceCode: piece250.code, vehicleId: IDS.oldTractorId })
    expect(second.ok).toBe(true)
    expect(second.duplicated).toBe(true)
    expect(second.state.events.filter((e) => e.type === '实装发放').length).toBe(eventsAfterFirst)
    expect(vl.actualLoadedKg(second.state, IDS.oldTractorId)).toBe(600)

    // 换一个幂等键、靠件状态护栏同样不重复
    const third = vl.attemptIssue(afterFirst, {
      slipCode: IDS.loadingSlipCode,
      pieceCode: piece250.code,
      vehicleId: IDS.oldTractorId,
      idempotencyKey: 'someone-else-retry-key',
    })
    expect(third.duplicated).toBe(true)
    expect(vl.actualLoadedKg(third.state, IDS.oldTractorId)).toBe(600)

    // 纯读取的重开不产生任何台账变化
    const reopen = vl.reopenSlip(afterFirst, IDS.loadingSlipCode)
    expect(reopen).not.toBeNull()
    expect(vl.actualLoadedKg(afterFirst, IDS.oldTractorId)).toBe(600)
  })

  it('250装旧车后，余50由合格车实际接走，300去向守恒', () => {
    const { state } = split250_50()
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    const p50 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 50)!
    const issue250 = vl.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId })
    const issue50 = vl.attemptIssue(issue250.state, { slipCode: IDS.loadingSlipCode, pieceCode: p50.code, vehicleId: IDS.qualifiedVehicleId })
    expect(issue50.ok).toBe(true)
    expect(vl.actualLoadedKg(issue50.state, IDS.oldTractorId)).toBe(600) // 350+250
    expect(vl.actualLoadedKg(issue50.state, IDS.qualifiedVehicleId)).toBe(50)
    const ledger = vl.reconcileLedger(issue50.state)
    expect(ledger.balanced).toBe(true)
    expect(ledger.slips[0].issuedKg).toBe(300)
    expect(ledger.slips[0].byStatus['已实装']).toBe(300)
    // 原350记录仍在
    expect(ledger.originalLoadedKg).toBe(350)
  })

  it('未实称的原300件不能凭计划量直接发放', () => {
    const state = fresh()
    const originalPiece = state.loadingSlips[0].pieces[0]
    const result = vl.attemptIssue(state, {
      slipCode: IDS.loadingSlipCode,
      pieceCode: originalPiece.code,
      vehicleId: IDS.oldTractorId,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('NOT_WEIGHED')
  })

  it('实发重量与实称件不一致必须拒绝', () => {
    const { state } = split250_50()
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    const result = vl.attemptIssue(state, {
      slipCode: IDS.loadingSlipCode,
      pieceCode: p250.code,
      vehicleId: IDS.oldTractorId,
      weightKg: 249,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('WEIGHT_MISMATCH')
  })
})

describe('方案二：改装联把原300全部改给合格车', () => {
  it('再次进入装备调用先核实际装载，预检给出350对账与超额结论', () => {
    const state = fresh()
    const pre = vl.preflightInvocation(state, IDS.loadingSlipCode)
    expect(pre.ok).toBe(true)
    expect(pre.actualLoadedKg).toBe(350)
    expect(pre.originalReconciliation.totalKg).toBe(350)
    expect(pre.remainingKg).toBe(250)
    expect(pre.view.overKg).toBe(50)
    expect(pre.readyAlternative?.id).toBe(IDS.qualifiedVehicleId)
    expect(pre.message).toContain('350')
  })

  it('核完实际装载后提交改车：改装联300交给合格车，旧车仍为350', () => {
    const state = fresh()
    const pre = vl.preflightInvocation(state, IDS.loadingSlipCode)
    expect(pre.ok).toBe(true)
    const change = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
      operator: '何涛',
      reason: '库管同意发改装联，原300全部给防B-026',
    })
    expect(change.ok).toBe(true)
    expect(change.data!.transfer.code).toMatch(/^ZG-20261208-/)
    expect(change.data!.transfer.originalWeighingCode).toBe(IDS.originalWeighingCode)
    expect(change.data!.transfer.weightKg).toBe(300)
    expect(vl.actualLoadedKg(change.state, IDS.oldTractorId)).toBe(350)
    expect(vl.actualLoadedKg(change.state, IDS.qualifiedVehicleId)).toBe(300)
    const slip = change.state.loadingSlips[0]
    expect(slip.pieces[0].status).toBe('已改车')
    expect(slip.confirmStatus).toBe('已完成')
    const ledger = vl.reconcileLedger(change.state)
    expect(ledger.balanced).toBe(true)
    expect(ledger.slips[0].transferredKg).toBe(300)
    expect(ledger.originalLoadedKg).toBe(350)
  })

  it('改装联重复提交幂等：不会再多移交一份300', () => {
    const state = fresh()
    const first = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    expect(first.ok).toBe(true)
    const second = vl.submitVehicleChange(first.state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    expect(second.ok).toBe(true)
    expect(second.duplicated).toBe(true)
    const transferEvents = second.state.events.filter((e) => e.type === '改车移交')
    expect(transferEvents.length).toBe(1)
    expect(vl.actualLoadedKg(second.state, IDS.qualifiedVehicleId)).toBe(300)
    expect(second.state.transferSlips).toHaveLength(1)
  })

  it('改车目标是未核载重候选车时拒绝，不开联、不落账', () => {
    const state = fresh()
    const result = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.noRatingCandidateId,
      weightKg: 300,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('CANDIDATE_RATING_NOT_APPROVED')
    expect(result.state.transferSlips).toHaveLength(0)
    expect(result.state.events.filter((e) => e.type === '改车移交')).toHaveLength(0)
  })

  it('冲突：250已实装旧车后，整单300改装被拒并给出退载/只改50两条路', () => {
    let state = fresh()
    const split = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId, signer: '王强' },
        { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId, signer: '王强' },
      ],
    })
    state = split.state
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    const issued = vl.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId })
    expect(issued.ok).toBe(true)
    state = issued.state

    const conflict = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    expect(conflict.ok).toBe(false)
    expect(conflict.conflict).toBe(true)
    expect(conflict.code).toBe('CONFLICT_PART_ALREADY_LOADED')
    expect(conflict.message).toContain('250')
    expect(conflict.message).toContain('退载')

    // 只改剩余 50 可以成功
    const change50 = vl.submitVehicleChange(state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 50,
    })
    expect(change50.ok).toBe(true)
    expect(change50.data!.transfer.weightKg).toBe(50)
    expect(vl.actualLoadedKg(change50.state, IDS.oldTractorId)).toBe(600) // 350+250
    expect(vl.actualLoadedKg(change50.state, IDS.qualifiedVehicleId)).toBe(50)
  })

  it('冲突可通过先退载250解除，之后整单300改装成功（退载件随同改装联重新改车）', () => {
    let state = fresh()
    const split = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId, signer: '王强' },
        { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId, signer: '王强' },
      ],
    })
    state = split.state
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    state = vl.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId }).state
    const returned = vl.returnLoad(state, {
      vehicleId: IDS.oldTractorId,
      pieceCode: p250.code,
      slipCode: IDS.loadingSlipCode,
      weightKg: 250,
      reason: '冲突处置：250退回库管重新安排',
      operator: '库管',
    })
    expect(returned.ok).toBe(true)
    expect(vl.actualLoadedKg(returned.state, IDS.oldTractorId)).toBe(350)

    const change = vl.submitVehicleChange(returned.state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
      operator: '何涛',
    })
    expect(change.ok).toBe(true)
    expect(change.data!.transfer.weightKg).toBe(300)
    // 新车合计接走 250（退载后改车）+ 50 = 300；旧车仍只有原 350
    expect(vl.actualLoadedKg(change.state, IDS.qualifiedVehicleId)).toBe(300)
    expect(vl.actualLoadedKg(change.state, IDS.oldTractorId)).toBe(350)
    const ledger = vl.reconcileLedger(change.state)
    expect(ledger.balanced).toBe(true)
  })
})

describe('实称签认（手机本地）与双入口同联', () => {
  it('签认记录关联同一张原称重联并生成单号', () => {
    const state = fresh()
    const sign = vl.signWeighing(state, {
      weighingCode: IDS.originalWeighingCode,
      weightKg: 350,
      signer: '何涛',
      device: 'phone-local',
      storage: 'localStorage',
      at: '2026-12-08T09:10:00+08:00',
    })
    expect(sign.ok).toBe(true)
    expect(sign.data!.signoff.weighingCode).toBe(IDS.originalWeighingCode)
    expect(sign.data!.signoff.device).toBe('phone-local')
    expect(sign.data!.signoff.code).toMatch(/^QS-20261208-/)
    // 装备调用预检读到的原称重联包含该签认
    const pre = vl.preflightInvocation(sign.state, IDS.loadingSlipCode)
    expect(pre.originalReconciliation.signoffCount).toBe(2)
  })

  it('缺少签认人应拒绝', () => {
    const result = vl.signWeighing(fresh(), { weighingCode: IDS.originalWeighingCode, signer: '  ' })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('SIGNER_REQUIRED')
  })
})

describe('断线重开恢复清单', () => {
  it('初始状态重开：原300待装且超额，应提示改车', () => {
    const view = vl.reopenSlip(fresh(), IDS.loadingSlipCode)
    expect(view).not.toBeNull()
    const item = view!.recovery.items.find((i) => i.pieceCode.startsWith('LS-LS-20261208-01-P300'))!
    expect(item.action).toBe('改车')
    expect(view!.recovery.summary.change).toBeGreaterThanOrEqual(1)
  })

  it('250已装、50待接时重开：250办结，50提示改车', () => {
    let state = fresh()
    const split = vl.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId, signer: '王强' },
        { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId, signer: '王强' },
      ],
    })
    state = split.state
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)!
    state = vl.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId }).state
    const plan = vl.recoveryPlan(state, IDS.loadingSlipCode)
    const items = plan.items
    const done250 = items.find((i) => i.weightKg === 250 && i.status === '已实装')
    const pending50 = items.find((i) => i.weightKg === 50)
    expect(done250?.action).toBeNull()
    expect(pending50?.action).toBe('改车')
    expect(pending50?.targetCode).toBe('防B-026')
  })

  it('整单改装完成后重开：没有待办改车/退载', () => {
    const change = vl.submitVehicleChange(fresh(), {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    const plan = vl.recoveryPlan(change.state, IDS.loadingSlipCode)
    expect(plan.summary.change).toBe(0)
    expect(plan.summary.return).toBe(0)
    expect(plan.items.every((i) => i.action === null)).toBe(true)
  })

  it('实际在载超过当前额定会产生退载待办', () => {
    const registered = vl.registerCandidate(fresh(), { plate: '临T-555', ratedLoadKg: 100, ratingApproved: true })
    // 手工注入一条与额定不符的实装台账（模拟换挂/称重异常）
    const hacked = JSON.parse(JSON.stringify(registered.state)) as vl.VehicleLoadState
    hacked.events.push({
      id: 'x1', idempotencyKey: 'hack-over', type: '实装发放',
      vehicleId: registered.data!.asset.id, weightKg: 120, at: '2026-12-08T10:00:00+08:00',
    })
    const plan = vl.recoveryPlan(hacked)
    expect(plan.warnings.some((w) => w.includes('退载'))).toBe(true)
    expect(plan.items.some((i) => i.action === '退载' && i.weightKg === 20)).toBe(true)
  })
})

describe('重量解析与快照', () => {
  it('parseWeightKg 容忍公斤/kg/吨文本', () => {
    expect(vl.parseWeightKg('900公斤')).toBe(900)
    expect(vl.parseWeightKg('600kg')).toBe(600)
    expect(vl.parseWeightKg('1.2吨')).toBe(1200)
    expect(vl.parseWeightKg(350)).toBe(350)
    expect(vl.parseWeightKg('')).toBeNull()
    expect(vl.parseWeightKg('abc')).toBeNull()
  })

  it('快照统计与剧本一致', () => {
    const snap = vl.vehicleLoadSnapshot(fresh())
    expect(snap.candidateCount).toBe(2)
    expect(snap.readyCandidateCount).toBe(1)
    expect(snap.unratedCandidateCount).toBe(1)
    expect(snap.pendingSlipCount).toBe(1)
    expect(snap.oldVehicleLoadedKg).toBe(350)
    expect(snap.signoffCount).toBe(1)
    expect(snap.balanced).toBe(true)
  })

  it('别名入口与主模块同一套规则', () => {
    expect(vl.registerTemporaryVehicle).toBe(vl.registerCandidate)
    expect(vl.changeVehicle).toBe(vl.submitVehicleChange)
    expect(vl.登记候选车).toBe(vl.registerCandidate)
    expect(vl.提交改车).toBe(vl.submitVehicleChange)
  })
})
