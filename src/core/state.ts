import { publicationCheck } from '../domain/publication'
import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { allocateLoans, cancelLoan, createLoan, seedLoans, validateLoanDraft } from '../domain/loans'
import { readState, storageKey, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import type { Item, LoanDraft, Parameters, Role, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], loans: structuredClone(seedLoans), role: 'operator' }
  const observers = new Set<() => void>()

  // 另一个页签写入后同步到内存，避免本页用过期快照覆盖别人的配卷结果。
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
      if (event.key !== storageKey) return
      const next = readState()
      if (!next) return
      current = next
      for (const refresh of observers) refresh()
    })
  }

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  // 同一站点的多个页签可能同时提交分配。用浏览器锁把“读最新数据 → 配卷 → 落盘”串行化，
  // 否则两个页签都基于各自的旧快照配卷，会把同一本借给两家。
  function exclusive<T>(run: () => T): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    return locks ? locks.request('loan-allocation', run) as Promise<T> : Promise.resolve(run())
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      const run = current.runs.find(run => run.id === runId)
      if (!run) return '这份演算记录已经不存在。'
      const blocked = publicationCheck(run)
      if (blocked) return blocked
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    requestLoan(draft: LoanDraft) {
      const error = validateLoanDraft(draft)
      if (error) return Promise.resolve({ ok: false, message: error })
      return exclusive(() => {
        // 以浏览器里最新落盘的借展数据为准，避免另一个页签的申请被覆盖。
        const base = readState() ?? current
        const failure = commit({ ...current, loans: [...base.loans, createLoan(draft)] })
        return failure ? { ok: false, message: failure } : { ok: true, message: '借展申请已登记，可纳入下一次分配。' }
      })
    },
    allocate(ids: string[]) {
      return exclusive(() => {
        const base = readState() ?? current
        const target = ids.filter(id => base.loans.some(loan =>
          loan.id === id && (loan.status === 'pending' || loan.status === 'waitlisted')))
        if (!target.length) return { ok: false, message: '请选择待分配或候补的借展申请。' }
        const failure = commit({ ...current, loans: allocateLoans(base.loans, target) })
        if (failure) return { ok: false, message: failure }
        return { ok: true, message: `已按成套优先、提交先后处理 ${target.length} 笔申请，结果见各馆理由。` }
      })
    },
    cancel(id: string) {
      return exclusive(() => {
        const base = readState() ?? current
        const result = cancelLoan(base.loans, id)
        if (!result.action.ok) return result.action
        const failure = commit({ ...current, loans: result.loans })
        return failure ? { ok: false, message: failure } : result.action
      })
    },
  }
}

export const workspace = createWorkspace()
