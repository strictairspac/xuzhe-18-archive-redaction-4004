import { useState } from 'react'
import type { FormEvent } from 'react'
import type { LoanAction, LoanDraft, LoanRequest } from '../core/types'
import { exhibitionInventory, exhibitionVolumes, formatPeriod, formatVolumes } from '../domain/loans'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'

const statusLabel: Record<LoanRequest['status'], string> = {
  pending: '待分配',
  granted: '已获配',
  waitlisted: '候补',
  cancelled: '已退订',
}

const statusTone: Record<LoanRequest['status'], 'good' | 'warn' | 'neutral'> = {
  pending: 'neutral',
  granted: 'good',
  waitlisted: 'warn',
  cancelled: 'neutral',
}

const emptyDraft: LoanDraft = { venue: '', volumes: [], start: '2026-12-15', end: '2026-12-28' }

export default function LoanBoard() {
  const { loans, role } = useWorkspace()
  const [selected, setSelected] = useState<string[]>([])
  const [draft, setDraft] = useState<LoanDraft>({ ...emptyDraft, volumes: [] })
  const [feedback, setFeedback] = useState<LoanAction>()
  const locked = role === 'reader'
  const open = loans.filter(loan => loan.status === 'pending' || loan.status === 'waitlisted')
  const grantedCount = loans.filter(loan => loan.status === 'granted').length

  function toggle(id: string) {
    setSelected(selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id])
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void workspace.requestLoan(draft).then(result => {
      setFeedback(result)
      if (result.ok) setDraft({ ...emptyDraft, volumes: [] })
    })
  }

  function allocate(ids: string[]) {
    setSelected([])
    void workspace.allocate(ids).then(setFeedback)
  }

  function cancel(id: string) {
    void workspace.cancel(id).then(setFeedback)
  }

  return <section className="panel loan-board">
    <div className="loan-head">
      <div>
        <h2>已签公开卷·展览本借展</h2>
        <p>甲卷、乙卷各一本。同一展期内一本只能借给一家；成套申请需各卷同时可用，凑齐才开场。</p>
      </div>
      <div className="loan-inventory" aria-label="展览本库存">
        {exhibitionInventory.map(({ volume, copies }) => <span key={volume} className="pill neutral">{volume} {copies} 本</span>)}
        <span className="pill good">已开场 {grantedCount} 家</span>
      </div>
    </div>

    <div className="loan-actions">
      <Button onClick={() => allocate(open.map(loan => loan.id))} disabled={locked || !open.length}>分配全部待办</Button>
      <Button onClick={() => allocate(selected)} disabled={locked || !selected.length}>分配所选（{selected.length}）</Button>
      <small>同批提交按“成套优先、提交先后、编号”依次配卷，后一位申请看不到已被前一位锁定的卷。</small>
    </div>
    {feedback && <p className={feedback.ok ? 'loan-note' : 'feedback'} role={feedback.ok ? 'status' : 'alert'}>{feedback.message}</p>}

    <div className="table-scroll loan-table">
      <table aria-label="借展申请与配卷理由">
        <thead><tr>
          <th scope="col">选择</th><th scope="col">展馆 / 展览</th><th scope="col">申请卷</th>
          <th scope="col">展期</th><th scope="col">状态</th><th scope="col">获配卷</th>
          <th scope="col">理由</th><th scope="col">操作</th>
        </tr></thead>
        <tbody>{!loans.length && <tr><td colSpan={8}>暂无借展申请。</td></tr>}
          {loans.map(loan => <tr key={loan.id} data-status={loan.status}>
            <td>{loan.status === 'pending' || loan.status === 'waitlisted'
              ? <input type="checkbox" aria-label={'选择 ' + loan.venue} checked={selected.includes(loan.id)} disabled={locked} onChange={() => toggle(loan.id)} />
              : '—'}</td>
            <th scope="row">{loan.venue}<small>{loan.set ? ' · 成套' : ''}</small></th>
            <td>{formatVolumes(loan.volumes)}</td>
            <td>{formatPeriod(loan.start, loan.end)}</td>
            <td><StatusPill tone={statusTone[loan.status]}>{statusLabel[loan.status]}</StatusPill></td>
            <td>{formatVolumes(loan.assigned)}</td>
            <td className="loan-reason">{loan.reason}</td>
            <td>{loan.status === 'granted'
              ? <Button className="small-button" disabled={locked} onClick={() => cancel(loan.id)}>退订</Button>
              : loan.status === 'cancelled'
                ? <Button className="small-button" disabled={locked} onClick={() => cancel(loan.id)}>重试退订</Button>
                : '—'}</td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <form className="loan-form" onSubmit={submit}>
      <h3>登记借展申请</h3>
      <div className="loan-form-grid">
        <label className="field"><span>展馆 / 展览</span><input value={draft.venue} disabled={locked}
          onChange={event => setDraft({ ...draft, venue: event.target.value })} placeholder="如 街史展、校展" /></label>
        <label className="field"><span>展期开始</span><input type="date" value={draft.start} disabled={locked}
          onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
        <label className="field"><span>展期结束</span><input type="date" value={draft.end} disabled={locked}
          onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
      </div>
      <fieldset className="loan-volumes" disabled={locked}><legend>申请卷</legend>
        {exhibitionVolumes.map(volume => <label key={volume}><input type="checkbox" checked={draft.volumes.includes(volume)}
          onChange={() => setDraft({ ...draft, volumes: draft.volumes.includes(volume) ? draft.volumes.filter(value => value !== volume) : [...draft.volumes, volume] })} />{volume}</label>)}
      </fieldset>
      <div className="actions"><Button primary type="submit" disabled={locked}>登记申请</Button>
        {locked && <small>访客仅可查看配卷结果。</small>}</div>
    </form>
  </section>
}
