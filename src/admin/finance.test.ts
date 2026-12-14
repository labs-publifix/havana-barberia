import { describe, expect, it } from 'vitest'
import { createSeed } from '@/data/mock/seed'
import type { Appointment, StaffCommission } from '@/domain/types'
import { zonedInstant } from '@/lib/time'
import {
  comparison,
  periodStats,
  cardFee,
  dailySales,
  defaultFinanceSettings,
  earnings,
  financeSettingsError,
  weekLabel,
  weekStart,
} from './finance'

const TZ = 'America/Mexico_City'
const seed = createSeed(zonedInstant('2026-11-01', '09:00', TZ))
const at = (date: string, time: string) => zonedInstant(date, time, TZ).toISOString()

const appt = (
  id: string,
  staffId: string,
  date: string,
  serviceIds: string[],
  tip = 0,
  status = 'completed',
): Appointment =>
  ({
    id,
    token: id,
    customerId: 'c1',
    customer: { name: 'Ana Ríos', phone: '', email: '' },
    staffId,
    serviceIds,
    startsAt: at(date, '11:00'),
    endsAt: at(date, '12:00'),
    durationMin: 60,
    totalPrice: 0,
    status,
    notes: '',
    createdAt: at(date, '09:00'),
    loyaltyToken: null,
    payment: { method: 'cash', amount: 280, tip, tipMethod: 'cash', paidAt: at(date, '12:00') },
  }) as Appointment

describe('finance', () => {
  it('weeks run Monday to Sunday', () => {
    expect(weekStart('2026-11-05')).toBe('2026-11-02')
    expect(weekStart('2026-11-08')).toBe('2026-11-02')
    expect(weekStart('2026-11-02')).toBe('2026-11-02')
    expect(weekLabel('2026-11-02')).toBe('2 – 8 de noviembre')
    expect(weekLabel('2026-10-26')).toBe('26 de oct – 1 de nov')
  })

  it('adds commissions per service, tips and advances; flags services with no rule', () => {
    const commissions: StaffCommission[] = [
      { staffId: 'leonardo', mode: 'percent', value: 40, overrides: { 'barba-premium': 50 } },
      { staffId: 'isaac', mode: 'percent', value: null, overrides: {} },
    ]
    const rows = earnings({
      appointments: [
        appt('a', 'leonardo', '2026-11-02', ['corte-adulto'], 50),
        appt('b', 'leonardo', '2026-11-03', ['barba-premium']),
        appt('c', 'leonardo', '2026-11-03', ['corte-adulto'], 0, 'no_show'),
        appt('d', 'leonardo', '2026-11-09', ['corte-adulto']),
        appt('e', 'isaac', '2026-11-04', ['corte-adulto']),
      ],
      services: seed.services,
      staff: seed.staff,
      commissions,
      advances: [{ id: 'x', staffId: 'leonardo', date: '2026-11-04', amount: 100, note: '' }],
      from: '2026-11-02',
      to: '2026-11-08',
      timeZone: TZ,
    })
    const leo = rows.find((r) => r.staffId === 'leonardo')!
    // Corte $280 × 40% = $112; barba premium $530 × 50% = $265.
    expect(leo).toMatchObject({ services: 2, commission: 377, tips: 50, advances: 100, pay: 327, missing: 0 })
    expect(rows.find((r) => r.staffId === 'isaac')).toMatchObject({ services: 1, commission: 0, missing: 1 })
  })

  it('totals sales per day', () => {
    const days = dailySales([appt('a', 'isaac', '2026-11-02', ['corte-adulto'])], '2026-11-02', '2026-11-04', TZ)
    expect(days.map((d) => [d.date, d.sales, d.count])).toEqual([
      ['2026-11-02', 280, 1],
      ['2026-11-03', 0, 0],
      ['2026-11-04', 0, 0],
    ])
  })

  it('starts the week on the configured day', () => {
    expect(weekStart('2026-11-05', 0)).toBe('2026-11-01')
    expect(weekStart('2026-11-05', 4)).toBe('2026-11-05')
    expect(weekStart('2026-11-04', 4)).toBe('2026-10-29')
  })

  it('adds fixed bonuses (marked or reached) and never pays commission on the free cut', () => {
    const bonusRules = defaultFinanceSettings().bonuses.map((b) => ({
      ...b,
      amount: 100,
      threshold: b.kind === 'services' ? 2 : 5,
    }))
    const free = appt('f', 'leonardo', '2026-11-04', ['corte-adulto'])
    free.payment = { ...free.payment!, amount: 0, rewardServiceId: 'corte-adulto' }
    const [leo] = earnings({
      appointments: [appt('a', 'leonardo', '2026-11-02', ['corte-adulto']), free],
      services: seed.services,
      staff: seed.staff.filter((s) => s.id === 'leonardo'),
      commissions: [{ staffId: 'leonardo', mode: 'percent', value: 40, overrides: {} }],
      bonusRules,
      bonusAwards: [{ weekStart: '2026-11-02', staffId: 'leonardo', bonusId: 'puntualidad' }],
      from: '2026-11-02',
      to: '2026-11-08',
      timeZone: TZ,
    })
    expect(leo!.commission).toBe(112)
    expect(leo!.lines[1]!.services[0]).toMatchObject({ price: 0, commission: 0 })
    expect(leo!.bonuses.map((b) => b.id)).toEqual(['puntualidad', 'meta-servicios'])
    expect(leo!.pay).toBe(112 + 200)
  })

  it('a per-service bonus pays its amount for every service done in the week', () => {
    const [leo] = earnings({
      appointments: [
        appt('a', 'leonardo', '2026-11-02', ['corte-adulto']),
        appt('b', 'leonardo', '2026-11-03', ['corte-adulto', 'corte-adulto']),
        appt('c', 'leonardo', '2026-11-10', ['corte-adulto']), // next week
      ],
      services: seed.services,
      staff: seed.staff.filter((s) => s.id === 'leonardo'),
      commissions: [{ staffId: 'leonardo', mode: 'fixed', value: 0, overrides: {} }],
      bonusRules: [
        { id: 'x-servicio', name: 'Por servicio', kind: 'per_service', threshold: null, amount: 5, active: true },
        { id: 'apagado', name: 'Apagado', kind: 'per_service', threshold: null, amount: 9, active: false },
      ],
      from: '2026-11-02',
      to: '2026-11-08',
      timeZone: TZ,
    })
    expect(leo!.bonuses).toEqual([{ id: 'x-servicio', name: 'Por servicio', amount: 15, count: 3, each: 5 }])
    expect(leo!.bonusTotal).toBe(15)
    expect(leo!.pay).toBe(15)
  })

  it('the same service twice (two haircuts) pays commission on both; the free cut covers only one', () => {
    const corte = seed.services.find((x) => x.id === 'corte-adulto')!.price
    const twice = appt('t', 'leonardo', '2026-11-03', ['corte-adulto', 'corte-adulto'])
    twice.payment = { ...twice.payment!, amount: corte, rewardServiceId: 'corte-adulto', rewardAmount: corte }
    const [leo] = earnings({
      appointments: [twice],
      services: seed.services,
      staff: seed.staff.filter((s) => s.id === 'leonardo'),
      commissions: [{ staffId: 'leonardo', mode: 'percent', value: 40, overrides: {} }],
      from: '2026-11-02',
      to: '2026-11-08',
      timeZone: TZ,
    })
    expect(leo!.services).toBe(2)
    expect(leo!.lines[0]!.services.map((x) => x.price)).toEqual([0, corte])
    expect(leo!.commission).toBe(Math.round(corte * 0.4))
  })

  it('validates finance settings and computes the card fee', () => {
    expect(financeSettingsError(defaultFinanceSettings())).toBeNull()
    expect(financeSettingsError({ ...defaultFinanceSettings(), cardFeePercent: 12 })).toMatch(/0 a 10/)
    const dup = defaultFinanceSettings()
    dup.bonuses[1]!.name = 'puntualidad'
    expect(financeSettingsError(dup)).toMatch(/dos bonos/)
    expect(cardFee(1000, 3.5)).toBe(35)
    expect(cardFee(1000, null)).toBe(0)
  })

  it('uses the commission rule in force on each date', () => {
    const rows = earnings({
      appointments: [
        appt('a', 'leonardo', '2026-11-02', ['corte-adulto']),
        appt('b', 'leonardo', '2026-11-05', ['corte-adulto']),
      ],
      services: seed.services,
      staff: seed.staff.filter((s) => s.id === 'leonardo'),
      commissions: [{ staffId: 'leonardo', mode: 'percent', value: 50, overrides: {} }],
      commissionHistory: [
        { staffId: 'leonardo', mode: 'percent', value: 40, overrides: {}, validFrom: '0000-01-01' },
        { staffId: 'leonardo', mode: 'percent', value: 50, overrides: {}, validFrom: '2026-11-04' },
      ],
      from: '2026-11-02',
      to: '2026-11-08',
      timeZone: TZ,
    })
    // $280 × 40% + $280 × 50%.
    expect(rows[0]!.commission).toBe(112 + 140)
  })

  it('summarizes a period and compares it with the previous one', () => {
    const s = periodStats(
      [
        appt('a', 'isaac', '2026-11-02', ['corte-adulto']),
        appt('b', 'isaac', '2026-11-03', ['corte-adulto'], 0, 'no_show'),
      ],
      [{ total: 260 }],
      '2026-11-10T00:00:00.000Z',
    )
    expect(s).toMatchObject({ sales: 540, products: 260, done: 1, avgTicket: 280, noShowRate: 50 })
    expect(comparison(120, 100, 'la semana anterior')).toBe('+20 % vs. la semana anterior')
    expect(comparison(80, 100, 'x')).toBe('-20 % vs. x')
    expect(comparison(80, 0, 'x')).toBeNull()
  })
})
