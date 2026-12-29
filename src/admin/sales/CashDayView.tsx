import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, Trash2 } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/buttonClass'
import { Skeleton } from '@/components/ui/Skeleton'
import { business } from '@/config/business'
import { cn } from '@/lib/cn'
import type { LocalDate } from '@/domain/types'
import { capitalize, formatDateLong, formatTime12, localDate, localTime, money } from '@/lib/time'
import { useAdminAuth, useAdminSession } from '../auth/AdminAuth'
import { errorMessage } from '../agenda/useAgendaActions'
import { cashDayStatus, cashSummary, closeBalanced, closeLines, methodLabels, productsSold } from '../cash'
import { expectedCash } from '../finance'
import { Input, Segmented } from '../ui/controls'
import { Card } from '../ui/Panel'
import { useToast } from '../ui/Toast'
import { isFinanceRole } from '../domain'
import { DayTips } from '../closes/DayTips'
import { Select } from '../ui/Select'
import {
  expenseCategories,
  expensePayLabels,
  expensePayOptions,
  expensePayToInput,
  type ExpenseCategory,
  type ExpensePay,
} from '../profit'

const tz = business.hours.timeZone
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8)

const CAPTURE_LABEL = {
  cash: 'Efectivo contado',
  card: 'Tarjeta (cierre de la terminal)',
  transfer: 'Transferencias recibidas',
} as const

interface Line {
  method: 'cash' | 'card' | 'transfer'
  label: string
  expected: number | null
  counted: number | null
  difference: number | null
}

/** «faltan $50» / «sobran $20». */
const diffText = (d: number) => (d > 0 ? `sobran ${money(d)}` : `faltan ${money(-d)}`)

/** «faltan $50 en transferencias, sobran $20 en tarjeta». */
const mismatchText = (c: Parameters<typeof closeLines>[0]) =>
  closeLines(c)
    .filter((l) => l.difference)
    .map((l) => `${diffText(l.difference!)} en ${l.label.toLowerCase()}`)
    .join(', ')

/**
 * Caja del día: what came in by method, cash taken out or put in, and the
 * count (arqueo) that closes the drawer. A closed day can't change unless the
 * owner or a manager reopens it.
 */
export function CashDayView({ date }: { date: LocalDate }) {
  const { repo } = useAdminAuth()
  const { user } = useAdminSession()
  const canReopen = isFinanceRole(user.role)
  const qc = useQueryClient()
  const toast = useToast()
  const today = localDate(new Date(), tz)
  const { data } = useQuery({ queryKey: ['admin', 'cash-day', date], queryFn: () => repo.getCashDay(date) })
  // «Gasto» says how it was paid (only cash from the drawer leaves it); «Retiro» is cash that
  // leaves without being an expense (to the bank, the owner…); «Entrada», cash put in.
  const [move, setMove] = useState({
    kind: 'expense' as 'expense' | 'out' | 'in',
    amount: '',
    concept: '',
    category: 'insumos' as ExpenseCategory,
    pay: '' as ExpensePay | '',
    confirmNegative: false,
  })
  const [count, setCount] = useState({ counted: '', card: '', transfer: '', note: '' })
  // Opening fund being typed (null: showing the saved one). Saved per day as soon as you press «Guardar».
  const [fundDraft, setFundDraft] = useState<string | null>(null)
  const [fundFor, setFundFor] = useState(date)
  if (fundFor !== date) {
    setFundFor(date)
    setFundDraft(null)
  }
  const [error, setError] = useState<string | null>(null)

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] })
  const onError = (e: unknown) => setError(errorMessage(e))
  const addMove = useMutation({
    mutationFn: async () => {
      if (move.kind === 'expense') {
        if (!move.pay) throw new Error('Elige cómo se pagó el gasto.')
        await repo.addExpense({
          date,
          category: move.category,
          concept: move.concept,
          amount: Number(move.amount),
          ...expensePayToInput(move.pay),
        })
        return move.pay
      }
      await repo.addCashMove({ date, kind: move.kind, amount: Number(move.amount), concept: move.concept })
      return null
    },
    onSuccess: async (pay) => {
      setMove((m) => ({ ...m, amount: '', concept: '', pay: '', confirmNegative: false }))
      setError(null)
      await refresh()
      if (pay)
        toast(
          pay === 'drawer'
            ? 'Gasto registrado: salió de la caja'
            : `Gasto registrado (${expensePayLabels[pay].toLowerCase()}): no toca la caja`,
        )
    },
    onError,
  })
  const delMove = useMutation({ mutationFn: (id: string) => repo.deleteCashMove(id), onSuccess: refresh, onError })
  const saveFund = useMutation({
    mutationFn: (amount: number) => repo.setOpeningFund(date, amount),
    onSuccess: async (f) => {
      setFundDraft(null)
      setError(null)
      await refresh()
      toast(`Fondo inicial guardado · ${money(f.amount)}`)
    },
    onError,
  })
  const close = useMutation({
    mutationFn: () =>
      repo.closeDay({
        date,
        openingFund: fund,
        counted: Number(count.counted),
        cardCounted: Number(count.card),
        transferCounted: Number(count.transfer),
        note: count.note,
      }),
    onSuccess: async (c) => {
      setError(null)
      setCount({ counted: '', card: '', transfer: '', note: '' })
      setFundDraft(null)
      await refresh()
      toast(closeBalanced(c) ? 'Caja cerrada · cuadra exacto' : `Caja cerrada · ${mismatchText(c)}`)
    },
    onError,
  })
  const reopen = useMutation({ mutationFn: () => repo.reopenDay(date), onSuccess: refresh, onError })

  if (!data) return <Skeleton className="h-64 rounded-lg" aria-busy="true" />

  const cash = cashSummary(data.appointments, data.sales)
  const sold = productsSold(data.appointments, data.sales)
  const closed = data.close
  const saved = data.fund ?? null
  const editingFund = !closed && (fundDraft !== null || !saved)
  const unsavedFund = fundDraft !== null && fundDraft !== '' && Number(fundDraft) !== (saved?.amount ?? -1)
  const fund = closed
    ? closed.openingFund
    : fundDraft !== null && fundDraft !== ''
      ? Number(fundDraft)
      : (saved?.amount ?? 0)
  const { ins, outs, expected } = expectedCash({
    openingFund: fund,
    cashCharges: cash.charges.cash,
    cashTips: cash.tips.cash,
    moves: data.moves,
  })
  const status = cashDayStatus(data, today)
  // A withdrawal, or an expense paid with the drawer's cash, can't leave it below zero without confirming.
  const leavesDrawer = move.kind === 'out' || (move.kind === 'expense' && move.pay === 'drawer')
  const wouldGoNegative = !!move.amount && Number(move.amount) > expected
  // One line per method: what it should be, what was counted or read, and the difference.
  const typed = (v: string) => (v === '' ? null : Number(v))
  const lines: Line[] = closed
    ? closeLines(closed)
    : [
        { method: 'cash' as const, label: 'Efectivo', expected, counted: typed(count.counted) },
        { method: 'card' as const, label: 'Tarjeta', expected: cash.inByMethod.card, counted: typed(count.card) },
        {
          method: 'transfer' as const,
          label: 'Transferencias',
          expected: cash.inByMethod.transfer,
          counted: typed(count.transfer),
        },
      ].map((l) => ({ ...l, difference: l.counted === null ? null : l.counted - l.expected }))
  const allCaptured = lines.every((l) => l.counted !== null)
  const totalExpected = lines.reduce((t, l) => t + (l.expected ?? 0), 0)
  const totalCounted = lines.reduce((t, l) => t + (l.counted ?? 0), 0)
  const off = lines.filter((l) => l.difference !== null && l.difference !== 0)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[15px] font-semibold">{capitalize(formatDateLong(date))}</h2>
        {closed ? (
          <Badge tone={status === 'mismatch' ? 'danger' : 'success'}>
            <Lock className="size-3.5" aria-hidden /> Cerrada por {closed.closedBy} ·{' '}
            {formatTime12(localTime(closed.closedAt, tz))}
          </Badge>
        ) : status === 'missing' ? (
          <Badge tone="danger">Sin corte de caja</Badge>
        ) : (
          <Badge tone="warning">Caja abierta</Badge>
        )}
      </div>
      {status === 'missing' && (
        <Alert tone="danger" title="No se hizo el corte de caja de este día.">
          Hubo cobros o movimientos y la caja quedó abierta. Cuenta el efectivo y ciérrala, o revisa con quien atendió.
        </Alert>
      )}
      {status === 'mismatch' && closed && (
        <Alert tone="danger" title={`El corte no cuadró: ${mismatchText(closed)}.`}>
          {closed.note
            ? `Nota del cierre: ${closed.note}`
            : 'Revisa los cobros, las formas de pago y los movimientos del día.'}
        </Alert>
      )}
      {error && <Alert tone="danger" title={error} />}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Card title="Efectivo en caja" className="min-w-0">
          <dl className="grid gap-2 text-sm">
            <div className="grid gap-1.5 rounded-md bg-fg/[0.03] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="font-medium">Fondo inicial</dt>
                <dd className="flex items-center gap-2">
                  {closed ? (
                    <span className="tabular font-semibold">{money(closed.openingFund)}</span>
                  ) : editingFund ? (
                    <>
                      <div className="w-28">
                        <Input
                          label="Fondo inicial"
                          hideLabel
                          prefix="$"
                          inputMode="numeric"
                          placeholder="0"
                          value={fundDraft ?? ''}
                          onChange={(e) => setFundDraft(digits(e.target.value))}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={fundDraft === null || fundDraft === '' || saveFund.isPending}
                        onClick={() => saveFund.mutate(Number(fundDraft))}
                        className={buttonClass({ size: 'sm' })}
                      >
                        Guardar
                      </button>
                      {saved && (
                        <button
                          type="button"
                          onClick={() => setFundDraft(null)}
                          className={buttonClass({ variant: 'ghost', size: 'sm' })}
                        >
                          Cancelar
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="tabular font-semibold">{money(saved!.amount)}</span>
                      <button
                        type="button"
                        onClick={() => setFundDraft(String(saved!.amount))}
                        className={buttonClass({ variant: 'secondary', size: 'sm' })}
                      >
                        Cambiar
                      </button>
                    </>
                  )}
                </dd>
              </div>
              <p className={cn('text-[12px]', unsavedFund ? 'text-red-700' : 'text-fg-muted')}>
                {closed
                  ? 'El efectivo con el que abrió la caja (quedó en el cierre).'
                  : unsavedFund
                    ? 'Sin guardar: ya cuenta en «Debe haber», pero presiona «Guardar» para que no se pierda.'
                    : saved
                      ? `Guardado por ${saved.by} (${formatTime12(localTime(saved.at, tz))}): es el efectivo con el que abrió la caja y se suma a «Debe haber».`
                      : 'El efectivo con el que abrió la caja (cambio). Escríbelo y presiona «Guardar»; se suma a «Debe haber».'}
              </p>
            </div>
            {(
              [
                ['Cobros en efectivo', cash.charges.cash],
                ['Propinas en efectivo', cash.tips.cash],
                ['Entradas', ins],
                ['Salidas', outs ? -outs : 0],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-fg-muted">{k}</dt>
                <dd className="tabular">{v < 0 ? `−${money(-v)}` : money(v)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold">
              <dt>Debe haber</dt>
              <dd className={cn('tabular', (closed ? closed.expected : expected) < 0 && 'text-red-700')}>
                {(closed ? closed.expected : expected) < 0
                  ? `−${money(-(closed ? closed.expected : expected))}`
                  : money(closed ? closed.expected : expected)}
              </dd>
            </div>
          </dl>
          {(closed ? closed.expected : expected) < 0 && (
            <Alert tone="danger" title="Salió más efectivo del que entró" className="mt-4">
              Revisa las salidas: si un gasto se pagó con transferencia o tarjeta, bórralo y regístralo como gasto con
              esa forma de pago (no sale de la caja). Si no capturaste el fondo inicial, escríbelo arriba.
            </Alert>
          )}
          <p className="mt-4 text-[13px] text-fg-muted">
            {cash.paidCount} {cash.paidCount === 1 ? 'cita cobrada' : 'citas cobradas'} y {cash.productPieces}{' '}
            {cash.productPieces === 1 ? 'producto vendido' : 'productos vendidos'} (en citas y mostrador).
          </p>
        </Card>

        <Card
          title="Corte de caja"
          description="Efectivo: cuéntalo en la caja. Tarjeta: el total del cierre de la terminal. Transferencias: lo recibido en el banco."
          className="min-w-0"
        >
          <div className="grid gap-4">
            <ul className="grid gap-3" aria-label="Corte por forma de pago">
              {lines.map((l) => (
                <li key={l.method} className="grid gap-1.5 rounded-md border border-line px-3 py-2.5">
                  <div className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-3">
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold">{CAPTURE_LABEL[l.method]}</p>
                      <p className="tabular text-fg-muted">
                        Debe haber {l.expected === null ? '—' : money(l.expected)}
                      </p>
                    </div>
                    {closed ? (
                      <p className="tabular text-right text-base font-semibold">
                        {l.counted === null ? '—' : money(l.counted)}
                      </p>
                    ) : (
                      <Input
                        label={CAPTURE_LABEL[l.method]}
                        hideLabel
                        prefix="$"
                        inputMode="numeric"
                        value={l.method === 'cash' ? count.counted : l.method === 'card' ? count.card : count.transfer}
                        onChange={(e) => {
                          const v = digits(e.target.value)
                          setCount((c) =>
                            l.method === 'cash'
                              ? { ...c, counted: v }
                              : l.method === 'card'
                                ? { ...c, card: v }
                                : { ...c, transfer: v },
                          )
                        }}
                      />
                    )}
                  </div>
                  {l.counted === null && closed ? (
                    <p className="text-[13px] text-fg-muted">No se capturó (cierre anterior a este cambio).</p>
                  ) : (
                    l.difference !== null && (
                      <p
                        className={cn(
                          'text-[13px] font-semibold',
                          l.difference === 0 ? 'text-success-700' : closed ? 'text-red-700' : 'text-warning-700',
                        )}
                      >
                        {l.difference === 0 ? 'Cuadra.' : `${capitalize(diffText(l.difference))}.`}
                      </p>
                    )
                  )}
                </li>
              ))}
            </ul>
            <div className="tabular flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line pt-3 text-sm">
              <span className="text-fg-muted">
                Total: debe haber <strong className="text-fg">{money(totalExpected)}</strong>
              </span>
              <span className="text-fg-muted">
                capturado <strong className="text-fg">{allCaptured ? money(totalCounted) : '—'}</strong>
              </span>
            </div>
            {allCaptured && (
              <p
                className={cn(
                  'rounded-md px-4 py-3 text-sm font-semibold',
                  !off.length
                    ? 'bg-success-100 text-success-700'
                    : closed
                      ? 'bg-red-100 text-red-700'
                      : 'bg-warning-100 text-warning-700',
                )}
                aria-live="polite"
              >
                {!off.length
                  ? 'Cuadra exacto en efectivo, tarjeta y transferencias.'
                  : `No cuadra: ${off.map((l) => `${diffText(l.difference!)} en ${l.label.toLowerCase()}`).join(', ')}.`}
              </p>
            )}
            {closed ? (
              <>
                {closed.note && <p className="text-sm text-fg-muted">Nota: {closed.note}</p>}
                {canReopen && (
                  <button
                    type="button"
                    onClick={() => reopen.mutate()}
                    disabled={reopen.isPending}
                    className={cn(buttonClass({ variant: 'secondary', size: 'sm' }), 'justify-self-start')}
                  >
                    Reabrir caja
                  </button>
                )}
              </>
            ) : (
              <>
                <Input
                  label="Nota (opcional)"
                  value={count.note}
                  onChange={(e) => setCount((c) => ({ ...c, note: e.target.value }))}
                />
                <button
                  type="button"
                  onClick={() => close.mutate()}
                  disabled={!allCaptured || close.isPending}
                  className={cn(buttonClass({ size: 'sm' }), 'justify-self-start')}
                >
                  <Lock className="size-4" aria-hidden /> Cerrar caja
                </button>
                {!allCaptured && (
                  <p className="text-[13px] text-fg-muted">
                    Captura los tres montos para cerrar (escribe 0 si no hubo pagos de esa forma).
                  </p>
                )}
              </>
            )}
          </div>
        </Card>
      </div>

      <DayTips appointments={data.appointments} />

      <Card
        title="Lo cobrado en el día"
        description="Servicios, productos (vendidos en la cita o en mostrador) y propinas, en todas las formas de pago."
        className="min-w-0"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ['Servicios', cash.servicesTotal],
              ['Productos', cash.productsTotal],
              ['Propinas', cash.tipsTotal],
              ['Total', cash.total],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-md border border-line px-3 py-2.5">
              <p className="text-[12px] text-fg-muted">{k}</p>
              <p className="tabular mt-0.5 text-lg font-semibold leading-tight">{money(v)}</p>
            </div>
          ))}
        </div>
        {sold.length ? (
          <ul className="mt-4 divide-y divide-line rounded-md border border-line" aria-label="Productos vendidos">
            {sold.map((p, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="tabular hidden w-20 shrink-0 text-fg-muted sm:block">
                  {formatTime12(localTime(p.at, tz))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">
                    {p.qty > 1 ? `${p.qty} × ` : ''}
                    {p.name}
                  </span>
                  <span className="text-fg-muted"> · {p.customer ? `en la cita de ${p.customer}` : 'mostrador'}</span>
                </span>
                <span className="tabular font-semibold">{money(p.total)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-fg-muted">Sin productos vendidos este día.</p>
        )}
      </Card>

      <Card
        title="Gastos, retiros y entradas"
        description="Un gasto dice cómo se pagó: solo «Efectivo de la caja» sale de la caja; transferencia, tarjeta o efectivo de fuera quedan como gasto sin tocar el corte. Retiro: efectivo que sale sin ser gasto (al banco, al dueño…). Entrada: cambio o efectivo que se agrega."
        className="min-w-0"
      >
        {!closed && (
          <form
            className="mb-4 grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              addMove.mutate()
            }}
          >
            <Segmented<'expense' | 'out' | 'in'>
              label="Tipo de movimiento"
              value={move.kind}
              onChange={(kind) => setMove((m) => ({ ...m, kind, confirmNegative: false }))}
              options={[
                { value: 'expense', label: 'Gasto' },
                { value: 'out', label: 'Retiro' },
                { value: 'in', label: 'Entrada' },
              ]}
            />
            <div
              className={cn(
                'grid items-end gap-3',
                move.kind === 'expense'
                  ? 'sm:grid-cols-2 lg:grid-cols-[140px_minmax(0,1fr)_200px_220px]'
                  : 'sm:grid-cols-[140px_minmax(0,1fr)]',
              )}
            >
              <Input
                label="Monto"
                prefix="$"
                inputMode="numeric"
                value={move.amount}
                onChange={(e) => setMove((m) => ({ ...m, amount: digits(e.target.value), confirmNegative: false }))}
              />
              <Input
                label="Concepto"
                placeholder={
                  move.kind === 'expense'
                    ? 'Ej. compra de toallas'
                    : move.kind === 'out'
                      ? 'Ej. depósito al banco'
                      : 'Ej. cambio para la caja'
                }
                value={move.concept}
                onChange={(e) => setMove((m) => ({ ...m, concept: e.target.value }))}
              />
              {move.kind === 'expense' && (
                <>
                  <Select
                    label="Categoría"
                    value={move.category}
                    onValueChange={(v) => setMove((m) => ({ ...m, category: v as ExpenseCategory }))}
                    options={Object.entries(expenseCategories).map(([value, label]) => ({ value, label }))}
                  />
                  <Select
                    label="Cómo se pagó"
                    value={move.pay}
                    onValueChange={(v) => setMove((m) => ({ ...m, pay: v as ExpensePay, confirmNegative: false }))}
                    options={[{ value: '', label: 'Elige cómo se pagó' }, ...expensePayOptions]}
                  />
                </>
              )}
            </div>
            {leavesDrawer && wouldGoNegative && (
              <Alert tone="warning" title={`La caja quedaría en −${money(Number(move.amount) - expected)}`}>
                <p>
                  Hoy solo hay {money(Math.max(0, expected))} en efectivo según el sistema
                  {fund ? '' : ' (sin contar el fondo inicial: escríbelo arriba si lo hay)'}. Si se pagó con
                  transferencia o tarjeta, elige esa forma de pago: no sale de la caja.
                </p>
                <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={move.confirmNegative}
                    onChange={(e) => setMove((m) => ({ ...m, confirmNegative: e.target.checked }))}
                  />
                  Sí salió de la caja
                </label>
              </Alert>
            )}
            <div>
              <button
                type="submit"
                disabled={
                  !move.amount ||
                  !move.concept.trim() ||
                  (move.kind === 'expense' && !move.pay) ||
                  (leavesDrawer && wouldGoNegative && !move.confirmNegative) ||
                  addMove.isPending
                }
                className={buttonClass({ size: 'sm' })}
              >
                {move.kind === 'expense'
                  ? 'Registrar gasto'
                  : move.kind === 'out'
                    ? 'Registrar retiro'
                    : 'Registrar entrada'}
              </button>
            </div>
          </form>
        )}
        {data.moves.length ? (
          <ul className="divide-y divide-line rounded-md border border-line" aria-label="Movimientos de caja">
            {data.moves.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="tabular hidden w-20 shrink-0 text-fg-muted sm:block">
                  {formatTime12(localTime(m.at, tz))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{m.concept}</span>
                  <span className="text-fg-muted"> · {m.by}</span>
                </span>
                <span className={cn('tabular font-semibold', m.kind === 'out' && 'text-fg-danger')}>
                  {m.kind === 'out' ? `−${money(m.amount)}` : `+${money(m.amount)}`}
                </span>
                {m.tipPayoutId ? (
                  // Undone only by voiding the payout (cash back and tips pending again).
                  <Badge tone="neutral">Se anula en Cierres › Propinas</Badge>
                ) : (
                  !closed && (
                    <button
                      type="button"
                      onClick={() => delMove.mutate(m.id)}
                      aria-label={`Quitar ${m.concept}`}
                      className="grid size-10 place-items-center rounded-full text-fg-muted hover:bg-fg/5 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Sin movimientos este día.</p>
        )}
        {!!data.expenses?.length && (
          <div className="mt-4">
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
              Gastos del día que no salen de la caja
            </h3>
            <ul className="divide-y divide-line rounded-md border border-line" aria-label="Gastos sin efectivo de caja">
              {data.expenses.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{e.concept}</span>
                    <span className="text-fg-muted">
                      {' '}
                      · {expenseCategories[e.category]} · {e.by}
                    </span>
                  </span>
                  <Badge tone="neutral">{expensePayLabels[e.cashMoveId ? 'drawer' : e.method]}</Badge>
                  <span className="tabular font-semibold">{money(e.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] text-fg-muted">
              Cuentan como gasto en Utilidades, pero no cambian lo que debe haber en la caja.
            </p>
          </div>
        )}
        <p className="mt-3 text-[13px] text-fg-muted">
          Las formas de pago del día:{' '}
          {(['cash', 'card', 'transfer'] as const)
            .map((k) => `${methodLabels[k]} ${money(cash.inByMethod[k])}`)
            .join(' · ')}
          .
        </p>
      </Card>
    </div>
  )
}
