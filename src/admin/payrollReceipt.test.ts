import { describe, expect, it } from 'vitest'
import type { BarberEarnings } from './finance'
import { payrollReceiptLines, payrollReceiptPdf } from './payrollReceipt'

const r = {
  staffId: 'isaac',
  name: 'Isaac Fuentes',
  lines: Array.from({ length: 40 }, (_, i) => ({
    appointmentId: `a${i}`,
    date: '2026-11-23',
    customer: `Cliente ${i}`,
    services: [],
    price: 280,
    tip: 0,
  })),
  services: 40,
  sales: 11200,
  commission: 4480,
  products: 2,
  productSales: 300,
  productCommission: 40,
  missing: 0,
  tips: 0,
  tipsApart: 350,
  advances: 500,
  bonuses: [{ id: 'puntualidad', name: 'Puntualidad', amount: 200 }],
  bonusTotal: 200,
  pay: 4180,
} as BarberEarnings

describe('recibo de nómina (ticket)', () => {
  it('lleva el resumen y el total, sin la lista de servicios', () => {
    const lines = payrollReceiptLines({ r, from: '2026-11-23', to: '2026-11-29', closed: true })
    expect(lines.map(([k]) => k)).toEqual([
      'Servicios realizados',
      'Ventas generadas',
      'Productos vendidos',
      'Comisión',
      'Bono: Puntualidad',
      'Anticipos',
    ])
    expect(lines.some(([k]) => k.startsWith('Cliente'))).toBe(false)
  })

  it('sale en 5 cm, dos copias, y corto aunque haya muchos servicios', async () => {
    const doc = await payrollReceiptPdf({ r, from: '2026-11-23', to: '2026-11-29', closed: true }, { logo: null })
    expect(doc.getNumberOfPages()).toBe(2)
    expect(Math.round(doc.internal.pageSize.getWidth())).toBe(50)
    expect(doc.internal.pageSize.getHeight()).toBeLessThan(160)
  })
})
