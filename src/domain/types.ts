/**
 * Booking domain. Pure TypeScript, camelCase, no framework or storage details.
 * The future Supabase implementation maps its snake_case rows to these types.
 */

export type ID = string
/** Calendar date in the business time zone, "YYYY-MM-DD". */
export type LocalDate = string
/** Wall-clock time in the business time zone, "HH:mm". */
export type LocalTime = string
/** Absolute instant, ISO 8601 in UTC ("2026-11-02T16:00:00.000Z"). */
export type Instant = string

export interface TimeRange {
  start: LocalTime
  end: LocalTime
}

/** Index 0 = Sunday … 6 = Saturday. An empty array means closed that day. */
export type WeeklySchedule = TimeRange[][]

export interface BusinessHours {
  timeZone: string
  weekly: WeeklySchedule
}

export interface ServiceCategory {
  id: ID
  name: string
  order: number
}

export interface Service {
  id: ID
  categoryId: ID
  name: string
  description: string
  durationMin: number
  /** MXN, whole pesos. */
  price: number
  active: boolean
  order: number
  /** Counts toward the loyalty card when the appointment is completed. */
  loyaltyEligible: boolean
}

/**
 * Product sold at the shop (shampoo, wax…). Cost and commission are captured
 * by the owner in the admin and only owner and manager see them; null means
 * "not captured yet". All amounts in whole MXN pesos.
 */
export interface Product {
  id: ID
  name: string
  /** Optional brand, shown under the name. */
  brand: string
  /** Public price. */
  price: number
  /** Production / purchase cost. */
  cost: number | null
  /** Fixed amount the barber earns per unit sold. */
  commission: number | null
  /** Photo (Supabase Storage URL; data URL in the demo). */
  imageUrl: string | null
  /** Available for sale. */
  active: boolean
  createdAt: Instant
}

export interface Staff {
  id: ID
  name: string
  role: 'barber'
  photoUrl: string | null
  active: boolean
  order: number
  /** Services this person performs; "all" for every active service. */
  serviceIds: ID[] | 'all'
  schedule: WeeklySchedule
  /** Short title shown with the name (e.g. "Barbero senior"); optional. */
  title?: string
  /** One or two sentences for the site's team section; optional. */
  bio?: string
  /** Removed from the shop but kept for history (hidden from Equipo, the site and booking). */
  archived?: boolean
}

/**
 * How a barber earns on services. Financial: owner and manager only, stored
 * apart from the public staff profile so it never reaches the site. `value`
 * null = not captured yet. Overrides set a different amount for specific
 * services, in the same mode (percent or fixed MXN).
 */
export interface StaffCommission {
  staffId: ID
  mode: 'percent' | 'fixed'
  value: number | null
  overrides: Record<ID, number>
}

/** Time the shop or a barber is not bookable (lunch, vacation, holiday, walk-in). */
export interface TimeBlock {
  id: ID
  /** null = whole shop. */
  staffId: ID | null
  startsAt: Instant
  endsAt: Instant
  reason: string
}

export interface CustomerContact {
  name: string
  /** National 10-digit format, digits only. */
  phone: string
  email: string
}

export interface Customer extends CustomerContact {
  id: ID
  createdAt: Instant
  /** Staff notes about the person (preferences, allergies…). */
  notes?: string
  /** Asked not to receive invitations to come back (appointment e-mails still go). */
  marketingOptOut?: boolean
}

export type AppointmentStatus = 'booked' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'

export interface Appointment {
  id: ID
  /** Unguessable token used in links to manage the appointment. */
  token: string
  customerId: ID
  customer: CustomerContact
  staffId: ID
  serviceIds: ID[]
  startsAt: Instant
  endsAt: Instant
  durationMin: number
  totalPrice: number
  status: AppointmentStatus
  notes: string
  createdAt: Instant
  /** Token of the customer's loyalty card, if any. */
  loyaltyToken: string | null
  /** Where it came from: the public site, the panel (phone, front desk) or a walk-in. */
  source?: AppointmentSource
  /** Booked outside the shop's hours or the barber's shift («Fuera de horario», owner/manager only). */
  afterHours?: boolean
  /** Recorded when the appointment is completed (feeds the daily cash count and finance). */
  payment?: AppointmentPayment
}

export type PaymentMethod = 'cash' | 'card' | 'transfer'

export interface AppointmentPayment {
  method: PaymentMethod
  /** Charged for the services (MXN, whole pesos). */
  amount: number
  /** Tip left for the barber; 0 when none. */
  tip: number
  /** How the tip was paid (card tips carry the terminal fee). */
  tipMethod: PaymentMethod
  paidAt: Instant
  /** Service covered by the loyalty free cut (not charged, no commission). */
  rewardServiceId?: ID
  /** How much of that service the free cut covered (a haircut's price; the rest is charged). */
  rewardAmount?: number
  /** Mixed payment: how the charge (services + products, without the tip) was split. */
  splits?: { method: PaymentMethod; amount: number }[]
  /** Products sold in the same ticket. */
  products?: SoldProduct[]
  /**
   * Discount authorized by the owner or a manager. Without a target it is on the
   * services; with one, on that service or product (a product's also sits on its line).
   */
  discount?: { amount: number; reason: string; authorizedBy: ID; authorizedByName: string; target?: DiscountTarget }
  /** Set when the owner corrected this charge afterwards. */
  correction?: Correction
  /** What the charge did to the stamps card (lets a correction undo it). */
  stampAdded?: boolean
  loyaltyBefore?: { stamps: number; rewardExpiresAt: Instant | null }
}

/** Who corrected a charge or a sale, when and why (owner or developer). */
export interface Correction {
  at: Instant
  by: string
  reason: string
}

export interface SoldProduct {
  productId: ID
  name: string
  qty: number
  price: number
  /** Fixed commission per unit for whoever sold it (null if not captured). */
  commission: number | null
  /** Discount tied to this line (pesos off the whole line), authorized at charge time. */
  discount?: number
}

/** What a discount was tied to: one service of the visit or one product of the ticket. */
export interface DiscountTarget {
  kind: 'service' | 'product'
  id: ID
  name: string
}

/**
 * Which service of the visit a discount tied to a service falls on (-1: none, or
 * it is on all services or on a product). With repeats, the first one not
 * covered by the free cut.
 */
export function discountedServiceAt(
  serviceIds: ID[],
  p: { discount?: { target?: { kind: string; id: ID } }; rewardServiceId?: ID } | null | undefined,
): number {
  const t = p?.discount?.target
  if (t?.kind !== 'service') return -1
  const rewardAt = p?.rewardServiceId ? serviceIds.indexOf(p.rewardServiceId) : -1
  const free = serviceIds.findIndex((id, i) => id === t.id && i !== rewardAt)
  return free >= 0 ? free : serviceIds.indexOf(t.id)
}

/** What a product line charged: catalog price × pieces, minus its discount. */
export const productLineTotal = (i: { price: number; qty: number; discount?: number }) =>
  i.price * i.qty - (i.discount ?? 0)

export type AppointmentSource = 'online' | 'panel' | 'walk_in'

export interface LoyaltyCard {
  token: string
  customerId: ID
  customerFirstName: string
  stamps: number
  goal: number
  /** Set when the card is full; the free cut must be redeemed before this date. */
  rewardExpiresAt: Instant | null
}

export interface BookingPolicy {
  slotStepMin: number
  minNoticeMin: number
  maxAdvanceDays: number
  /** Minutes a barber waits before the slot can be released as no-show. */
  toleranceMin: number
  /** Optional cleanup time after each appointment. */
  bufferMin: number
  /** Cancel or reschedule allowed up to this many minutes before start. */
  changeCutoffMin: number
  maxActiveAppointmentsPerCustomer: number
  loyaltyGoal: number
  rewardValidityDays: number
}

export interface Slot {
  startsAt: Instant
  endsAt: Instant
  /** Local start time "HH:mm" for display and grouping. */
  time: LocalTime
  available: boolean
  /** Barber that would take this slot (assigned for "any"); null when unavailable. */
  staffId: ID | null
}

export type StaffChoice = ID | 'any'

export interface NewAppointment {
  serviceIds: ID[]
  staffId: StaffChoice
  startsAt: Instant
  customer: CustomerContact
  notes: string
  privacyAccepted: true
}
