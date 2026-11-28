import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppProviders } from '@/app/AppProviders'
import { MockBookingRepository } from '@/data/mock/MockBookingRepository'
import { createSeed } from '@/data/mock/seed'
import { addDays, localDate, zonedInstant } from '@/lib/time'
import AdminApp from './AdminApp'
import { MockAdminRepository } from './data/mock/MockAdminRepository'

const TZ = 'America/Mexico_City'
const today = localDate(new Date(), TZ)
const yesterday = addDays(today, -1)
const twoDaysAgo = addDays(today, -2)

/** A paid appointment on a given day, built from the demo's first service. */
function paidOn(date: string, i: number) {
  const at = zonedInstant(date, '12:00', TZ).toISOString()
  return {
    id: `cash-${i}`,
    token: `cash-${i}`,
    customerId: `cc-${i}`,
    customer: { name: `Cliente ${i}`, phone: '', email: '' },
    staffId: 'isaac',
    serviceIds: ['corte-adulto'],
    startsAt: at,
    endsAt: at,
    durationMin: 45,
    totalPrice: 280,
    status: 'completed' as const,
    notes: '',
    createdAt: at,
    loyaltyToken: null,
    payment: { method: 'cash' as const, amount: 280, tip: 0, tipMethod: 'cash' as const, paidAt: at },
  }
}

async function renderCaja(query = 'vista=caja') {
  const seed = createSeed(new Date())
  const db = {
    ...seed,
    appointments: [paidOn(twoDaysAgo, 1), paidOn(yesterday, 2)],
    sales: [],
    cashMoves: [],
    // Two days ago was closed $50 short; yesterday was never closed.
    dailyCloses: [
      {
        date: twoDaysAgo,
        openingFund: 500,
        expected: 780,
        counted: 730,
        difference: -50,
        cardExpected: 0,
        cardCounted: 0,
        cardDifference: 0,
        transferExpected: 0,
        transferCounted: 0,
        transferDifference: 0,
        note: '',
        closedBy: 'Recepción',
        closedAt: zonedInstant(twoDaysAgo, '20:40', TZ).toISOString(),
      },
    ],
  }
  const booking = new MockBookingRepository({ storage: null, initial: db })
  const admin = new MockAdminRepository({ storage: null, booking })
  await admin.demo.switchTo('u-owner')
  const user = userEvent.setup()
  render(
    <AppProviders repository={booking}>
      <MemoryRouter initialEntries={[`/admin/ventas?${query}`]}>
        <Routes>
          <Route path="/admin/*" element={<AdminApp repository={admin} />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
  return { user, booking, admin }
}

const pick = async (user: ReturnType<typeof userEvent.setup>, label: string, option: string) => {
  await user.click(screen.getByRole('combobox', { name: label }))
  await user.click(await screen.findByRole('option', { name: option }))
}

describe('Ventas › Caja', () => {
  it('warns about the last week: a day without a close and a close that did not match', async () => {
    await renderCaja()
    const alert = await screen.findByText(/Atención: 1 día sin corte de caja y 1 cierre que no cuadró/)
    expect(alert).toBeInTheDocument()
  })

  it('a custom range shows each day with its status, flagged in red', async () => {
    await renderCaja(`vista=caja&periodo=rango&desde=${addDays(today, -3)}&hasta=${today}`)
    expect(await screen.findByRole('radio', { name: 'Personalizado', checked: true })).toBeInTheDocument()
    const table = await screen.findByRole('table')
    const row = (date: string) =>
      within(table)
        .getAllByRole('row')
        .find((r) => r.textContent?.includes(date))!
    const fmt = (d: string) => Number(d.slice(8)).toString()
    expect(within(table).getAllByRole('row')).toHaveLength(5) // header + 4 days
    expect(row(` ${fmt(yesterday)} de`)).toHaveTextContent('Sin corte')
    expect(row(` ${fmt(twoDaysAgo)} de`)).toHaveTextContent('No cuadró')
    expect(row(` ${fmt(twoDaysAgo)} de`)).toHaveTextContent('−$50')
    expect(row(` ${fmt(today)} de`)).toHaveTextContent('Abierta')
    expect(screen.getByText('Días con alerta').nextSibling).toHaveTextContent('2')
  })

  it('opening a day without a close says so in red', async () => {
    const { user } = await renderCaja()
    const alert = await screen.findByText(/Atención:/)
    const chip = within(alert.closest('[role="alert"], div')!.parentElement!).getAllByRole('button')
    await user.click(chip.find((b) => b.textContent?.includes('sin corte'))!)
    expect(await screen.findByText('No se hizo el corte de caja de este día.')).toBeInTheDocument()
  })

  it('an expense paid by transfer or card is an expense but never leaves the drawer', async () => {
    const { user, booking, admin } = await renderCaja(`vista=caja&periodo=dia&desde=${yesterday}`)
    await screen.findByRole('list', { name: 'Corte por forma de pago' })
    // No default payment method: it has to be chosen.
    await user.type(screen.getByLabelText('Monto'), '850')
    await user.type(screen.getByLabelText('Concepto'), 'Luz CFE')
    const save = screen.getByRole('button', { name: 'Registrar gasto' })
    expect(save).toBeDisabled()
    await pick(user, 'Cómo se pagó', 'Transferencia')
    // $850 is more than the $280 in the drawer, but a transfer doesn't take it from there: no warning.
    expect(screen.queryByText(/La caja quedaría en/)).not.toBeInTheDocument()
    await user.click(save)
    expect(await screen.findByText('Gasto registrado (transferencia): no toca la caja')).toBeInTheDocument()
    expect(booking.adminCashDay(yesterday).moves).toHaveLength(0)
    const gastos = await screen.findByRole('list', { name: 'Gastos sin efectivo de caja' })
    expect(gastos).toHaveTextContent('Luz CFE')
    const profit = await admin.getProfit(yesterday, yesterday)
    expect(profit.expenses).toMatchObject([{ concept: 'Luz CFE', amount: 850, method: 'transfer', cashMoveId: null }])
  })

  it('an expense paid from the drawer is a cash move; going below zero asks to confirm', async () => {
    const { user, booking, admin } = await renderCaja(`vista=caja&periodo=dia&desde=${yesterday}`)
    await screen.findByRole('list', { name: 'Corte por forma de pago' })
    await user.type(screen.getByLabelText('Monto'), '300')
    await user.type(screen.getByLabelText('Concepto'), 'Toallas')
    await pick(user, 'Cómo se pagó', 'Efectivo de la caja')
    // Only $280 came in cash that day (no opening fund typed): confirm before going negative.
    expect(screen.getByText('La caja quedaría en −$20')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Registrar gasto' })
    expect(save).toBeDisabled()
    await user.click(screen.getByLabelText('Sí salió de la caja'))
    await user.click(save)
    expect(await screen.findByText('Gasto registrado: salió de la caja')).toBeInTheDocument()
    const moves = booking.adminCashDay(yesterday).moves
    expect(moves).toMatchObject([{ kind: 'out', amount: 300, concept: 'Toallas' }])
    expect((await admin.getProfit(yesterday, yesterday)).expenses).toMatchObject([
      { concept: 'Toallas', method: 'cash', cashMoveId: moves[0]!.id },
    ])
    expect(await screen.findByText('Salió más efectivo del que entró')).toBeInTheDocument()
    // If the cash didn't leave after all, deleting the withdrawal also deletes the expense.
    await user.click(screen.getByRole('button', { name: 'Quitar Toallas' }))
    await screen.findByText('Sin movimientos este día.')
    expect((await admin.getProfit(yesterday, yesterday)).expenses).toHaveLength(0)
  })

  it('the close asks for cash, the card terminal and transfers, and flags any difference', async () => {
    const { user } = await renderCaja(`vista=caja&periodo=dia&desde=${yesterday}`)
    const box = await screen.findByRole('list', { name: 'Corte por forma de pago' })
    expect(within(box).getAllByRole('listitem')).toHaveLength(3)
    expect(within(box).getByLabelText('Efectivo contado')).toBeInTheDocument()
    expect(within(box).getByLabelText('Tarjeta (cierre de la terminal)')).toBeInTheDocument()
    expect(within(box).getByLabelText('Transferencias recibidas')).toBeInTheDocument()
    const close = screen.getByRole('button', { name: 'Cerrar caja' })
    await user.type(screen.getByLabelText('Efectivo contado'), '280')
    expect(close).toBeDisabled()
    await user.type(screen.getByLabelText('Tarjeta (cierre de la terminal)'), '50')
    await user.type(screen.getByLabelText('Transferencias recibidas'), '0')
    expect(screen.getByText('No cuadra: sobran $50 en tarjeta.')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Tarjeta (cierre de la terminal)'))
    await user.type(screen.getByLabelText('Tarjeta (cierre de la terminal)'), '0')
    expect(screen.getByText('Cuadra exacto en efectivo, tarjeta y transferencias.')).toBeInTheDocument()
    await user.click(close)
    expect(await screen.findByText('Caja cerrada · cuadra exacto')).toBeInTheDocument()
  })
})
