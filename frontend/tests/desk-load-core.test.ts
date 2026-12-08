/**
 * 手机静态页核心 public/desk/load-core.js 的场景测试。
 * 该文件是无依赖 ESM（浏览器与 vitest 都可直接导入），与 TS 领域核心规则一致。
 */
import { describe, expect, it } from 'vitest'
import * as core from '../public/desk/load-core.js'

const IDS = core.SCENARIO_IDS

describe('手机端装载核心 · 剧本', () => {
  it('初始容量与待装原因正确', () => {
    const state = core.createScenarioState()
    expect(core.governingRating(state, IDS.oldTractorId).kg).toBe(600)
    expect(core.actualLoadedKg(state, IDS.oldTractorId)).toBe(350)
    const view = core.listPendingLoads(state)[0]
    expect(view.remainingKg).toBe(250)
    expect(view.overKg).toBe(50)
    expect(view.reasons.map((r) => r.text).join('')).toContain('换挂录入失败')
  })

  it('未核候选车不能接收；拆分 250+50 并发放后守恒、幂等', () => {
    let state = core.createScenarioState()
    const reg = core.registerCandidate(state, { plate: '临T-909' })
    expect(reg.ok).toBe(true)
    state = reg.state
    const candidate = reg.data.asset
    expect(core.checkBoarding(state, { vehicleId: candidate.id, weightKg: 5 }).code).toBe(
      'CANDIDATE_RATING_NOT_APPROVED',
    )

    const split = core.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId, signer: '王强' },
        { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId, signer: '王强' },
      ],
    })
    expect(split.ok).toBe(true)
    state = split.state
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)
    const p50 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 50)

    const issue250 = core.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId })
    expect(issue250.ok).toBe(true)
    state = issue250.state
    expect(core.actualLoadedKg(state, IDS.oldTractorId)).toBe(600)

    const retry = core.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId })
    expect(retry.duplicated).toBe(true)
    expect(core.actualLoadedKg(retry.state, IDS.oldTractorId)).toBe(600)

    const issue50 = core.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p50.code, vehicleId: IDS.qualifiedVehicleId })
    expect(issue50.ok).toBe(true)
    state = issue50.state
    expect(core.actualLoadedKg(state, IDS.qualifiedVehicleId)).toBe(50)
    expect(core.reconcileLedger(state).balanced).toBe(true)
    expect(core.reconcileOriginalWeights(state, IDS.originalWeighingCode).totalKg).toBe(350)
  })

  it('改装联整单300与重复提交幂等', () => {
    const first = core.submitVehicleChange(core.createScenarioState(), {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    expect(first.ok).toBe(true)
    expect(core.actualLoadedKg(first.state, IDS.oldTractorId)).toBe(350)
    expect(core.actualLoadedKg(first.state, IDS.qualifiedVehicleId)).toBe(300)
    const second = core.submitVehicleChange(first.state, {
      slipCode: IDS.loadingSlipCode,
      toVehicleId: IDS.qualifiedVehicleId,
      weightKg: 300,
    })
    expect(second.duplicated).toBe(true)
    expect(second.state.transferSlips).toHaveLength(1)
  })

  it('冲突时整单300被拒，退载后可整单改车', () => {
    let state = core.createScenarioState()
    state = core.splitPendingLoad(state, {
      slipCode: IDS.loadingSlipCode,
      pieces: [
        { weightKg: 250, targetVehicleId: IDS.oldTractorId },
        { weightKg: 50, targetVehicleId: IDS.qualifiedVehicleId },
      ],
    }).state
    const p250 = state.loadingSlips[0].pieces.find((p) => p.weightKg === 250)
    state = core.attemptIssue(state, { slipCode: IDS.loadingSlipCode, pieceCode: p250.code, vehicleId: IDS.oldTractorId }).state
    const conflict = core.submitVehicleChange(state, { slipCode: IDS.loadingSlipCode, toVehicleId: IDS.qualifiedVehicleId, weightKg: 300 })
    expect(conflict.ok).toBe(false)
    expect(conflict.conflict).toBe(true)

    state = core.returnLoad(state, { vehicleId: IDS.oldTractorId, pieceCode: p250.code, slipCode: IDS.loadingSlipCode, weightKg: 250, reason: '退载' }).state
    const changed = core.submitVehicleChange(state, { slipCode: IDS.loadingSlipCode, toVehicleId: IDS.qualifiedVehicleId, weightKg: 300 })
    expect(changed.ok).toBe(true)
    expect(changed.data.transfer.weightKg).toBe(300)
  })

  it('重开恢复清单能指出待改车件', () => {
    const view = core.reopenSlip(core.createScenarioState(), IDS.loadingSlipCode)
    expect(view.recovery.summary.change).toBeGreaterThan(0)
  })
})
