import type { LoanAction, LoanDraft, LoanRequest, LoanStatus, LoanVolume } from '../core/types'

export const exhibitionVolumes: LoanVolume[] = ['甲卷', '乙卷']

type Booking = { volume: LoanVolume; start: string; end: string; venue: string }

/**
 * 每卷只有一本已签公开卷的展览本，同一展期内一本只能借给一家。
 * 这一份库存是整个站点共享的硬约束，展示页的获配与候补都以它为准。
 */
export const exhibitionInventory = exhibitionVolumes.map(volume => ({ volume, copies: 1 }))

export const seedLoans: LoanRequest[] = [
  {
    id: 'L-STREET',
    venue: '街史展',
    volumes: ['甲卷', '乙卷'],
    set: true,
    start: '2026-12-15',
    end: '2026-12-28',
    submittedAt: '2026-12-06T09:00:00.000Z',
    status: 'pending',
    assigned: [],
    reason: '待分配：成套申请需甲、乙两卷在同展期同时可用，凑齐才开场。',
  },
  {
    id: 'L-SCHOOL-A',
    venue: '校展·甲',
    volumes: ['甲卷'],
    set: false,
    start: '2026-12-15',
    end: '2026-12-28',
    submittedAt: '2026-12-06T09:00:00.000Z',
    status: 'pending',
    assigned: [],
    reason: '待分配：只借甲卷一本。',
  },
  {
    id: 'L-SCHOOL-B',
    venue: '校展·乙',
    volumes: ['乙卷'],
    set: false,
    start: '2026-12-15',
    end: '2026-12-28',
    submittedAt: '2026-12-06T09:00:00.000Z',
    status: 'pending',
    assigned: [],
    reason: '待分配：只借乙卷一本。',
  },
]

export function overlaps(start: string, end: string, otherStart: string, otherEnd: string) {
  return start <= otherEnd && otherStart <= end
}

export function formatPeriod(start: string, end: string) {
  if (start === end) return start
  if (start.slice(0, 4) === end.slice(0, 4) && start.slice(5, 7) === end.slice(5, 7)) {
    return `${start}～${end.slice(8, 10)}`
  }
  return `${start}～${end}`
}

export function formatVolumes(volumes: LoanVolume[]) {
  return volumes.length ? volumes.join('、') : '—'
}

function bookings(loans: LoanRequest[]): Booking[] {
  return loans
    .filter(loan => loan.status === 'granted')
    .flatMap(loan => loan.assigned.map(volume => ({ volume, start: loan.start, end: loan.end, venue: loan.venue })))
}

function blockers(loans: LoanRequest[], volume: LoanVolume, start: string, end: string) {
  return bookings(loans).filter(booking =>
    booking.volume === volume && overlaps(start, end, booking.start, booking.end))
}

function order(a: LoanRequest, b: LoanRequest) {
  return Number(b.set) - Number(a.set)
    || a.submittedAt.localeCompare(b.submittedAt)
    || a.id.localeCompare(b.id)
}

function grantedReason(loan: LoanRequest) {
  const period = formatPeriod(loan.start, loan.end)
  if (loan.set) return `获配整套：甲、乙两卷在展期 ${period} 均未借出，成套展品保住。`
  return `获配 1 本：${formatVolumes(loan.volumes)}在展期 ${period} 未借出。`
}

function waitlistReason(loan: LoanRequest, loans: LoanRequest[]) {
  const parts = loan.volumes.map(volume => {
    const used = blockers(loans, volume, loan.start, loan.end)
    if (!used.length) return ''
    const where = used.map(booking => `${booking.venue}（${formatPeriod(booking.start, booking.end)}）`).join('、')
    return `${volume}在重叠展期已借给${where}`
  }).filter(Boolean)
  if (loan.set) return `候补：${parts.join('；')}。成套申请需两卷同时可用，等待整套退订后一并配卷。`
  return `候补：${parts.join('；')}，等待该卷退订后按序配卷。`
}

function cancelReason(loan: LoanRequest) {
  if (loan.set) return '已整套退订：甲、乙两卷同时腾出，按候补申请重新配卷。'
  return `已退订：${formatVolumes(loan.assigned)}腾出，按候补申请重新配卷。`
}

/**
 * 在一个批次里按“成套优先、提交先后、编号”的顺序配卷。
 * 后处理的申请能看见本批次已配出的卷，因此同一本在重叠展期只会借给一家。
 */
export function allocateLoans(loans: LoanRequest[], ids: string[]): LoanRequest[] {
  const next = loans.map(loan => ({ ...loan, assigned: [...loan.assigned] }))
  const queue = next
    .filter(loan => ids.includes(loan.id) && (loan.status === 'pending' || loan.status === 'waitlisted'))
    .sort(order)
  for (const loan of queue) {
    const taken = loan.volumes.filter(volume => blockers(next, volume, loan.start, loan.end).length > 0)
    if (!taken.length) {
      loan.status = 'granted'
      loan.assigned = [...loan.volumes]
      loan.reason = grantedReason(loan)
    } else {
      loan.status = 'waitlisted'
      loan.assigned = []
      loan.reason = waitlistReason(loan, next)
    }
  }
  return next
}

export function cancelLoan(loans: LoanRequest[], id: string): { loans: LoanRequest[]; action: LoanAction } {
  const request = loans.find(loan => loan.id === id)
  if (!request) return { loans, action: { ok: false, message: '未找到这笔借展申请。' } }
  if (request.status === 'cancelled') {
    return { loans, action: { ok: true, message: `${request.venue}已退订，本次重试未重复释放已转借的展品。` } }
  }
  if (request.status !== 'granted') {
    return { loans, action: { ok: false, message: `${request.venue}尚未获配，无需退订。` } }
  }

  const reason = cancelReason(request)
  const freed = [...request.assigned]
  let next = loans.map(loan => loan.id === id
    ? { ...loan, status: 'cancelled' as LoanStatus, assigned: [], reason }
    : { ...loan, assigned: [...loan.assigned] })

  const waiting = next.filter(loan => loan.status === 'waitlisted').map(loan => loan.id)
  if (waiting.length) next = allocateLoans(next, waiting)
  const granted = next.filter(loan => waiting.includes(loan.id) && loan.status === 'granted')

  const message = request.set
    ? `整套退订${request.venue}：${formatVolumes(freed)}已同时腾出。`
    : `退订${request.venue}：${formatVolumes(freed)}已腾出。`
  return {
    loans: next,
    action: { ok: true, message: message + (granted.length ? `候补获配：${granted.map(loan => loan.venue).join('、')}。` : '当前没有可获配的候补申请。') },
  }
}

export function validateLoanDraft(draft: LoanDraft) {
  if (!draft.venue.trim()) return '请填写展馆或展览名称。'
  if (!draft.volumes.length) return '请至少选择一卷展览本。'
  if (!draft.start || !draft.end) return '请填写展期的起止日期。'
  if (draft.start > draft.end) return '展期结束日期应晚于开始日期。'
  return ''
}

export function createLoan(draft: LoanDraft, id = crypto.randomUUID(), at = new Date().toISOString()): LoanRequest {
  return {
    id,
    venue: draft.venue.trim(),
    volumes: [...draft.volumes],
    set: draft.volumes.length > 1,
    start: draft.start,
    end: draft.end,
    submittedAt: at,
    status: 'pending',
    assigned: [],
    reason: draft.volumes.length > 1
      ? '待分配：成套申请需所选各卷在同展期同时可用，凑齐才开场。'
      : `待分配：只借${formatVolumes(draft.volumes)}一本。`,
  }
}
