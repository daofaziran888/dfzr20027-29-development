import type { EntryRow } from '@/data/types'

export const MODULE = 'vehicle'
export const ENTITY = '应急车辆'
export const NAME = '车辆管理'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["车牌号", "车辆类型", "载重", "停放位置", "油量", "司机", "状态"]
export const REQUIRED_FIELDS = ["车牌号", "车辆类型", "载重"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交应急车辆": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// 车辆管理扩展：手机端「临时车无载重资料」入口所需的候选车登记、载重核对、
// 临时装载联发放、拆分（250+50）、改装联改车、实称签认与断线恢复。
// 手机静态页 public/desk/vehicle.html 与本工作台视图共用同一 localStorage 键与联号。
export * from './vehicle-load'
