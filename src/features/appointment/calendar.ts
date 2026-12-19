import type { Appointment, Service } from '@/domain/types'
import { business } from '@/config/business'
import { routes } from '@/app/routes'
import { buildIcs, downloadIcs } from '@/lib/ics'
import { lineName, serviceLines } from '@/lib/serviceLines'

export function addToCalendar(a: Appointment, services: Service[], changeCutoffMin = business.policy.changeCutoffMin) {
  const chosen = a.serviceIds.map((id) => services.find((s) => s.id === id)).filter((s): s is Service => !!s)
  const names = serviceLines(chosen).map(({ service, qty }) => lineName(service.name, qty))
  const manageUrl = `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}${routes.manage(a.token)}`
  const ics = buildIcs({
    uid: a.id,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    title: `${business.name}: ${names.join(', ')}`,
    location: business.address,
    description: `Para cancelar o reprogramar (hasta ${changeCutoffMin / 60} h antes): ${manageUrl}\nTeléfono: ${business.phoneDisplay}`,
    url: manageUrl,
  })
  downloadIcs('cita-havana-barberia.ics', ics)
}
