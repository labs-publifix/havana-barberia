import logoUrl from '@/assets/brand/logo-ticket.png'
import { business } from '@/config/business'
import type { LocalDate } from '@/domain/types'
import { money } from '@/lib/time'
import type { BarberEarnings } from './finance'
import { TICKET_WIDTH_MM } from './ticket'

/**
 * Weekly payroll receipt for the 58 mm thermal printer: only the summary and
 * the total to pay (no list of services, so the ticket stays short), with a
 * line for the barber to sign. The detail stays on screen in Cierres ›
 * Nómina semanal. Two copies (barber and shop) as two pages.
 */

const WIDTH = TICKET_WIDTH_MM
const M = 6
const LOGO_W = 32
const LOGO_RATIO = 306 / 480
const INK = 0.1

const dmy = (d: string) => d.split('-').reverse().join('/')

async function loadLogo(): Promise<Uint8Array | null> {
  try {
    const res = await fetch(logoUrl)
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null
  } catch {
    return null
  }
}

export type PayrollCopy = 'barbero' | 'barbería'

export interface PayrollReceiptInput {
  r: BarberEarnings
  from: LocalDate
  to: LocalDate
  /** The week is closed (frozen receipts); otherwise it's a preview. */
  closed: boolean
}

/** The lines of the receipt, in order (also what the tests check). */
export function payrollReceiptLines({ r }: PayrollReceiptInput): [string, string][] {
  return [
    ['Servicios realizados', String(r.services)],
    ['Ventas generadas', money(r.sales)],
    ['Productos vendidos', `${r.products} · ${money(r.productSales ?? 0)}`],
    ['Comisión', money(r.commission)],
    ...(r.tips ? ([['Propinas', money(r.tips)]] as [string, string][]) : []),
    ...r.bonuses.map(
      (b) =>
        [`Bono: ${b.name}${b.count ? ` (${b.count} × ${money(b.each ?? 0)})` : ''}`, money(b.amount)] as [
          string,
          string,
        ],
    ),
    ...(r.advances ? ([['Anticipos', `-${money(r.advances)}`]] as [string, string][]) : []),
  ]
}

export async function payrollReceiptPdf(
  input: PayrollReceiptInput,
  opts: { copies?: PayrollCopy[]; logo?: Uint8Array | null } = {},
) {
  const { jsPDF } = await import('jspdf')
  const logo = opts.logo === undefined ? await loadLogo() : opts.logo
  const copies = opts.copies ?? ['barbero', 'barbería']
  const inner = WIDTH - M * 2
  const { r, from, to, closed } = input

  const draw = (doc: InstanceType<typeof jsPDF>, copy: PayrollCopy) => {
    let y = 4
    doc.setTextColor(0)
    const lh = (size: number) => size * 0.4
    const put = (text: string, x: number, at: number, align?: 'center' | 'right') => {
      doc.setLineWidth(INK)
      doc.text(text, x, at, { align, renderingMode: 'fillThenStroke' })
    }
    const center = (text: string, size: number, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size)
      for (const line of doc.splitTextToSize(text, inner) as string[]) {
        y += lh(size)
        put(line, WIDTH / 2, y, 'center')
      }
      y += 0.6
    }
    const row = (left: string, right = '', size = 9, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size)
      const room = right ? inner - doc.getTextWidth(right) - 2 : inner
      const lines = doc.splitTextToSize(left, room) as string[]
      lines.forEach((line, i) => {
        y += lh(size)
        put(line, M, y)
        if (i === 0 && right) put(right, WIDTH - M, y, 'right')
        y += 0.7
      })
    }
    const field = (label: string, value: string, size = 9) => {
      doc.setFont('helvetica', 'bold').setFontSize(size)
      const lw = doc.getTextWidth(`${label} `)
      doc.setFont('helvetica', 'normal')
      const lines = doc.splitTextToSize(value, inner - lw) as string[]
      lines.forEach((line, i) => {
        y += lh(size)
        if (i === 0) {
          doc.setFont('helvetica', 'bold')
          put(label, M, y)
          doc.setFont('helvetica', 'normal')
        }
        put(line, M + lw, y)
        y += 0.7
      })
    }
    const rule = (solid = false) => {
      y += 1.4
      doc.setLineWidth(solid ? 0.5 : 0.35)
      doc.setLineDashPattern(solid ? [] : [0.8, 0.8], 0)
      doc.line(M, y, WIDTH - M, y)
      doc.setLineDashPattern([], 0)
      y += 1.2
    }

    if (logo) {
      const h = LOGO_W * LOGO_RATIO
      doc.addImage(logo, 'PNG', (WIDTH - LOGO_W) / 2, y, LOGO_W, h)
      y += h + 1.5
    } else {
      center(business.name.toUpperCase(), 12, true)
    }
    for (const line of business.ticketAddressLines) center(line, 8)
    center(`Tel. ${business.phoneDisplay}`, 8)
    rule(true)

    center('RECIBO DE NÓMINA', 11, true)
    if (!closed) center('(semana sin cerrar: preliminar)', 8)
    y += 0.4
    field('Barbero:', r.name)
    field('Semana:', from === to ? dmy(from) : `${dmy(from).slice(0, 5)} al ${dmy(to)}`)
    rule()

    for (const [k, v] of payrollReceiptLines(input)) row(k, v)
    y += 0.6
    row('A PAGAR', money(r.pay), 12, true)
    if (r.tipsApart) {
      y += 0.4
      center(`Propinas pagadas aparte: ${money(r.tipsApart)} (no se suman)`, 7.5)
    }
    rule(true)

    center('Recibí de conformidad la cantidad de', 8)
    center(`${money(r.pay)} por mi nómina de la semana.`, 8, true)
    y += 16
    doc.setLineWidth(0.4)
    doc.line(M + 2, y, WIDTH - M - 2, y)
    y += 1
    center('Firma', 8)
    center(r.name, 9, true)
    y += 1
    center(`Copia ${copy}`, 7.5)
    return y + 6
  }

  const probe = new jsPDF({ unit: 'mm', format: [WIDTH, 1200] })
  const heights = copies.map((c) => Math.ceil(draw(probe, c)))
  const doc = new jsPDF({ unit: 'mm', format: [WIDTH, heights[0]!], orientation: 'portrait' })
  copies.forEach((c, i) => {
    if (i > 0) doc.addPage([WIDTH, heights[i]!], 'portrait')
    draw(doc, c)
  })
  doc.setProperties({ title: `Recibo de nómina · ${r.name} · ${dmy(from)}` })
  return doc
}

/** Open the receipt with the print dialog ready (download if pop-ups are blocked). */
export async function printPayrollReceipt(input: PayrollReceiptInput) {
  const doc = await payrollReceiptPdf(input)
  doc.autoPrint()
  const url = doc.output('bloburl')
  const w = window.open(url, '_blank')
  if (!w) doc.save(`recibo-nomina-${input.r.name.toLowerCase().replace(/\s+/g, '-')}-${input.from}.pdf`)
}
