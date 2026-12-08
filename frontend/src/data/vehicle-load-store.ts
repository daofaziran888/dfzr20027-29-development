import {
  createScenarioState,
  VEHICLE_LOAD_STORAGE_KEY,
  type VehicleLoadState,
} from '@/domain/vehicle-load'

/**
 * 临时车装载核对的本机持久化。
 * 与手机静态页 public/desk/load-core.js 使用同一个键
 * `flood-control-patrol:vehicle-load:v1` 和同一份状态形状，
 * 因此「车辆管理手机入口」与「装备调用入口」在同一台设备上看到同一张原称重联。
 */

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

function isState(value: unknown): value is VehicleLoadState {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<VehicleLoadState>
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.assets) &&
    Array.isArray(candidate.weighingSlips) &&
    Array.isArray(candidate.loadingSlips) &&
    Array.isArray(candidate.transferSlips) &&
    Array.isArray(candidate.events) &&
    Array.isArray(candidate.signoffs)
  )
}

let cache: VehicleLoadState | null = null

/** 读取本机状态；首次打开播种题目剧本（900/600、350 实装、300 待装）。 */
export function loadVehicleLoadState(): VehicleLoadState {
  if (cache) return cache
  const seeded = createScenarioState()
  if (!hasLocalStorage()) {
    cache = seeded
    return cache
  }
  const raw = window.localStorage.getItem(VEHICLE_LOAD_STORAGE_KEY)
  if (!raw) {
    saveVehicleLoadState(seeded)
    cache = seeded
    return cache
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isState(parsed)) {
      const fallback = createScenarioState()
      saveVehicleLoadState(fallback)
      cache = fallback
      return cache
    }
    cache = parsed
    return cache
  } catch {
    const fallback = createScenarioState()
    saveVehicleLoadState(fallback)
    cache = fallback
    return cache
  }
}

/** 全量落盘（领域函数返回的新状态）。实称签认随状态一起保存在手机本机。 */
export function saveVehicleLoadState(state: VehicleLoadState): void {
  cache = state
  if (!hasLocalStorage()) return
  try {
    window.localStorage.setItem(VEHICLE_LOAD_STORAGE_KEY, JSON.stringify(state))
  } catch (error) {
    // 配额不足 / 隐私模式：保留内存态并把错误抛给界面提示
    throw new Error(`本机保存失败：${error instanceof Error ? error.message : '存储空间不可用'}`)
  }
}

/** 恢复题目初始示例场景（清空本机装载核对状态）。 */
export function resetVehicleLoadState(): VehicleLoadState {
  const fresh = createScenarioState()
  saveVehicleLoadState(fresh)
  return fresh
}

export function vehicleLoadStorageKey(): string {
  return VEHICLE_LOAD_STORAGE_KEY
}
