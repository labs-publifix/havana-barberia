/** Maximum services in one online booking (the booking function refuses more). */
export const MAX_BOOKING_SERVICES = 6

/**
 * The services of a booking grouped by id, in the order first chosen, with how
 * many of each (e.g. two kids' haircuts: one line, qty 2).
 */
export function serviceLines<S extends { id: string }>(items: S[]): { service: S; qty: number }[] {
  const out: { service: S; qty: number }[] = []
  for (const s of items) {
    const line = out.find((l) => l.service.id === s.id)
    if (line) line.qty++
    else out.push({ service: s, qty: 1 })
  }
  return out
}

/** "Corte de niño" or "2 × Corte de niño". */
export const lineName = (name: string, qty: number) => (qty > 1 ? `${qty} × ${name}` : name)
