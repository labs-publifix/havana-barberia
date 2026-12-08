import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '@/app/AppProviders'
import { MockBookingRepository } from '@/data/mock/MockBookingRepository'
import { createSeed, type MockDb } from '@/data/mock/seed'
import { zonedInstant } from '@/lib/time'
import AdminApp from './AdminApp'
import { MockAdminRepository } from './data/mock/MockAdminRepository'

const NOW = zonedInstant('2026-11-25', '19:00', 'America/Mexico_City')

async function renderAs(userId: string, path: string) {
  const db: MockDb = { ...createSeed(NOW), blocks: [] }
  const booking = new MockBookingRepository({ storage: null, initial: db, now: () => new Date() })
  const admin = new MockAdminRepository({ storage: null, booking })
  await admin.demo.switchTo(userId)
  render(
    <AppProviders repository={booking}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/*" element={<AdminApp repository={admin} />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
}

describe('mantenimiento', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('un barbero ve solo su propia tarjeta de comisiones', async () => {
    await renderAs('u-leonardo', '/admin/comisiones')
    const list = await screen.findByRole('list', { name: 'Comisiones por barbero' })
    const cards = within(list)
      .getAllByRole('listitem')
      .filter((li) => li.parentElement === list)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toHaveTextContent('Leonardo')
    expect(list).not.toHaveTextContent('Isaac')
  })

  it('el dueño corrige el cobro de una cita desde Ventas › Tickets', async () => {
    await renderAs('u-owner', '/admin/ventas')
    const links = await screen.findAllByRole('link', { name: /^Corregir cobro de / })
    expect(links.length).toBeGreaterThan(0)
    expect(links[0]).toHaveAttribute('href', expect.stringMatching(/\/admin\/agenda\?fecha=\d{4}-\d{2}-\d{2}&cita=/))
  })

  it('recepción no ve la opción de corregir cobros', async () => {
    await renderAs('u-reception', '/admin/ventas')
    await screen.findAllByRole('button', { name: /^Imprimir ticket de / })
    expect(screen.queryAllByRole('link', { name: /^Corregir cobro de / })).toHaveLength(0)
  })
})
