import type {
  Appointment,
  BookingPolicy,
  Customer,
  ID,
  LocalDate,
  LoyaltyCard,
  PaymentMethod,
  Product,
  Service,
  ServiceCategory,
  Slot,
  Staff,
  TimeBlock,
  WeeklySchedule,
} from '@/domain/types'
import type { SlotQuery } from '@/data'
import type { TipPayout, TipsOverview } from '../tips'
import type {
  AdminCatalog,
  AdminFinance,
  CashDay,
  OpeningFund,
  AdminSettings,
  BusinessHoursChange,
  ExpenseInput,
  InviteResult,
  ProfitData,
  EmailSettings,
  AdminTeam,
  AdminChange,
  AdminNewAppointment,
  AdminSession,
  AdminUser,
  AgendaDay,
  NewBlock,
  PaymentInput,
  PolicyInput,
  ProductInput,
  ServiceInput,
  StaffInput,
  StaffStatusChange,
  StatusChangeResult,
  UserInput,
} from '../domain'
import type { CustomerSummary } from '../customers/model'
import type { Advance, BonusAward, CashMove, DailyClose, FinanceSettings, PayrollClose, ProductSale } from '../finance'
import type { Expense } from '../profit'
import type { InviteKind, InviteState } from '../customers/winback'

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Correo o contraseña incorrectos.')
    this.name = 'InvalidCredentialsError'
  }
}

export class InvalidMfaCodeError extends Error {
  constructor() {
    super('El código no es válido o ya expiró.')
    this.name = 'InvalidMfaCodeError'
  }
}

/**
 * The only way the admin UI reads or writes data. Today: MockAdminRepository.
 * Next (hito 1C): a Supabase implementation —
 * signIn → auth.signInWithPassword, verifyMfa → auth.mfa.challengeAndVerify,
 * listUsers → a staff/profiles table protected by RLS.
 * Later deliveries add agenda, customers, catalog, team, settings and finance methods.
 */
/** Corte de caja: what was counted or read for each payment method. */
export interface CloseDayInput {
  date: LocalDate
  openingFund: number
  /** Cash counted in the drawer. */
  counted: number
  /** Card terminal's closing total. */
  cardCounted: number
  /** Transfers received in the bank. */
  transferCounted: number
  note: string
}

export interface AdminRepository {
  getSession(): Promise<AdminSession | null>
  signIn(email: string, password: string): Promise<AdminSession>
  verifyMfa(code: string): Promise<AdminSession>
  signOut(): Promise<void>
  listUsers(): Promise<AdminUser[]>
  /** One day of the agenda (all barbers; the UI filters by role). */
  getAgendaDay(date: LocalDate): Promise<AgendaDay>

  // Agenda actions (staff). Errors: SlotUnavailableError, InvalidRequestError, NotFoundError.
  /** Free slots for staff bookings: no minimum notice, up to 90 days ahead. */
  getAvailableSlots(query: SlotQuery): Promise<Slot[]>
  /** Confirm, complete (may add a loyalty stamp), mark no-show or cancel. */
  setAppointmentStatus(id: ID, status: StaffStatusChange): Promise<StatusChangeResult>
  /** Complete with its payment (method, tip); may add a loyalty stamp. Only once it started. */
  completeAppointment(id: ID, payment: PaymentInput): Promise<StatusChangeResult>
  createAppointment(input: AdminNewAppointment): Promise<Appointment>
  rescheduleAppointment(id: ID, change: { startsAt: string; staffId: ID }): Promise<Appointment>
  updateAppointmentNotes(id: ID, notes: string): Promise<Appointment>
  createBlock(input: NewBlock): Promise<TimeBlock>
  deleteBlock(id: ID): Promise<void>
  // Corrections (owner and developer only; a reason is required where there is money).
  /** Services, customer and notes of an appointment that is not charged yet. */
  editAppointment(id: ID, change: { serviceIds: ID[]; customerId: ID; notes: string }): Promise<Appointment>
  /** Replace a charge (same time, cash day and week); stamps follow. Errors: closed day or week. */
  correctPayment(id: ID, payment: PaymentInput & { serviceIds: ID[] }, reason: string): Promise<StatusChangeResult>
  /** Undo a charge: the appointment is open again and the stamps card goes back. */
  voidPayment(id: ID, reason: string): Promise<void>
  correctSale(
    id: ID,
    sale: { items: { productId: ID; qty: number }[]; staffId: ID; method: PaymentMethod },
    reason: string,
  ): Promise<ProductSale>
  voidSale(id: ID, reason: string): Promise<void>
  findCustomers(query: string): Promise<Customer[]>
  getLoyaltyForCustomer(customerId: ID): Promise<LoyaltyCard | null>

  // Customers (Clientes). Supabase: a view with the same summary per customer.
  listCustomers(): Promise<CustomerSummary[]>
  /** Summary plus every appointment of one customer (newest first). */
  getCustomer(id: ID): Promise<{ summary: CustomerSummary; appointments: Appointment[] } | null>
  /** Register a customer without an appointment (desk roles). Errors: InvalidRequestError (taken or invalid). */
  createCustomer(input: { name: string; phone: string; email: string; notes: string }): Promise<Customer>
  /** Contact details and notes. Errors: InvalidRequestError (phone/email taken or invalid). */
  updateCustomer(id: ID, patch: { name: string; phone: string; email: string; notes: string }): Promise<Customer>
  /** Only customers without appointments. Errors: InvalidRequestError (has appointments). */
  deleteCustomer(id: ID): Promise<void>
  /** Move a duplicate's appointments, stamps and missing contact data into `intoId`, then delete it. */
  mergeCustomers(fromId: ID, intoId: ID): Promise<Customer>
  // Catalog (Servicios y precios). Errors: InvalidRequestError with a message to show.
  getCatalog(): Promise<AdminCatalog>
  /** Create (no id) or update a service, including who performs it. */
  saveService(input: ServiceInput): Promise<Service>
  /** Only services never used in an appointment; used ones are hidden instead. */
  deleteService(id: ID): Promise<void>
  moveService(id: ID, dir: -1 | 1): Promise<void>
  saveCategory(input: { id?: ID; name: string }): Promise<ServiceCategory>
  moveCategory(id: ID, dir: -1 | 1): Promise<void>
  /** Only empty categories. */
  deleteCategory(id: ID): Promise<void>

  // Team (Equipo y horarios).
  getTeam(): Promise<AdminTeam>
  /** Create or update a barber; returns upcoming appointments the change leaves outside their shifts or services. */
  saveStaff(input: StaffInput): Promise<{ staff: Staff; outside: Appointment[] }>
  /**
   * Owner, developer and manager. Without history the barber is deleted; with
   * history (appointments, sales, payroll, a panel user) archived. Refused while
   * upcoming appointments remain.
   */
  deleteStaff(id: ID): Promise<'deleted' | 'archived'>
  moveStaff(id: ID, dir: -1 | 1): Promise<void>
  /** Store a barber photo (already resized) and return its URL. */
  uploadStaffPhoto(image: Blob): Promise<string>

  // Finance preview (phase 2). Supabase: views under RLS (a barber reads only their own rows).
  getFinance(from: LocalDate, to: LocalDate): Promise<AdminFinance>
  addAdvance(input: { staffId: ID; date: LocalDate; amount: number; note: string }): Promise<Advance>
  deleteAdvance(id: ID): Promise<void>
  getFinanceSettings(): Promise<FinanceSettings>
  /** Finanzas › Utilidades (owner, developer and manager). */
  getProfit(from: LocalDate, to: LocalDate): Promise<ProfitData>
  addExpense(input: ExpenseInput): Promise<Expense>
  deleteExpense(id: ID): Promise<void>
  // Payroll weeks (owner and manager). A closed week freezes its receipts.
  closeWeek(weekStart: LocalDate): Promise<PayrollClose>
  markPaid(weekStart: LocalDate, staffId: ID, paid: boolean): Promise<void>
  /** Owner only. */
  reopenWeek(weekStart: LocalDate): Promise<void>
  // Daily cash (desk roles). Changes are refused once the day is closed.
  getCashDay(date: LocalDate): Promise<CashDay>
  /** One CashDay per date from `from` to `to` (inclusive): Caja by week, month or range and its warnings. */
  getCashRange(from: LocalDate, to: LocalDate): Promise<CashDay[]>
  addCashMove(input: { date: LocalDate; kind: 'out' | 'in'; amount: number; concept: string }): Promise<CashMove>
  deleteCashMove(id: ID): Promise<void>
  /** Save the day's opening fund (desk roles; the day must be open). */
  setOpeningFund(date: LocalDate, amount: number): Promise<OpeningFund>
  /**
   * Save the count: cash in the drawer, the card terminal's closing total and
   * the transfers received. What each should be is computed on the server.
   */
  closeDay(input: CloseDayInput): Promise<DailyClose>
  /** Owner and manager only. */
  reopenDay(date: LocalDate): Promise<void>
  // Tips paid apart (Cierres › Propinas). Owner, developer and manager.
  /** What each barber is owed in tips (every pending appointment) and the rule applied. */
  getTips(): Promise<TipsOverview>
  /** Payouts made between two dates (paid date), newest first; voided ones included. */
  getTipPayouts(from: LocalDate, to: LocalDate): Promise<TipPayout[]>
  /**
   * Pay a barber every pending tip with cash from today's drawer (a cash move in
   * their name). `expected` is the amount shown: if it changed, nothing is paid.
   */
  payTips(staffId: ID, expected: number): Promise<TipPayout>
  /** The tips go back to pending and the cash back to the drawer. */
  voidTipPayout(id: ID, reason: string): Promise<TipPayout>
  /** Owner and manager. Errors: InvalidRequestError. */
  saveFinanceSettings(input: FinanceSettings): Promise<FinanceSettings>
  setBonusAward(award: BonusAward, on: boolean): Promise<void>
  /** Owner, developer and manager: the shop's opening hours (the frame for every barber). */
  saveBusinessHours(weekly: WeeklySchedule): Promise<BusinessHoursChange>
  /**
   * Private link for a phone calendar subscription (null: the whole shop; barbers
   * only their own). `reset` makes a new link and the old one stops working.
   */
  getCalendarLink(staffId: ID | null, reset?: boolean): Promise<string>
  /** Owner and manager: e-mail test mode and the latest e-mails. */
  getEmailSettings(): Promise<EmailSettings>
  setCustomerEmails(on: boolean): Promise<void>
  /** Up to 5 e-mails; each invalid one is refused. */
  setTeamEmails(emails: string[]): Promise<string[]>
  /** Owner, developer and manager: days for «Por recuperar» and the daily e-mail invitation cap. */
  setInviteSettings(input: { winbackDays: number; inviteDailyLimit: number }): Promise<void>
  /** Clientes › Por recuperar (desk roles). */
  getInviteState(): Promise<InviteState>
  /** Queue e-mail invitations (daily cap, once every 30 days, never to opted-out customers). */
  inviteCustomers(ids: ID[], kind: InviteKind): Promise<InviteResult>
  /** A WhatsApp invitation sent from the phone, recorded so the spacing applies. */
  logWhatsappInvite(id: ID, kind: InviteKind): Promise<void>
  /** https link from Google Business Profile › «Pedir reseñas»; empty clears it. */
  setGoogleReviewUrl(url: string): Promise<string>
  /** Counter sale of products (prices and commissions from the catalog). */
  createSale(input: {
    items: { productId: ID; qty: number }[]
    staffId: ID | null
    method: PaymentMethod
  }): Promise<ProductSale>

  // Settings (Ajustes). Owner and manager. Supabase: a settings row and the profiles table.
  getSettings(): Promise<AdminSettings>
  /** Errors: InvalidRequestError. Returns how many loyalty cards a lower goal completed. */
  savePolicy(input: PolicyInput): Promise<{ policy: BookingPolicy; cardsCompleted: number }>
  /**
   * Owner only. Invite (no id) or update a user. Rules: unique email, a barber is
   * linked to one profile, nobody demotes or deactivates themselves, and there is
   * always an active owner. Supabase: auth.admin.inviteUserByEmail + profiles.
   */
  saveUser(input: UserInput): Promise<AdminUser>

  // Products (sold at the shop). Cost, commission and margin are for owner and manager only.
  listProducts(): Promise<Product[]>
  saveProduct(input: ProductInput): Promise<Product>
  deleteProduct(id: ID): Promise<void>
  /**
   * Store a product photo (already resized by the browser) and return its URL.
   * Supabase: upload to a Storage bucket and return the public URL.
   */
  uploadProductImage(image: Blob): Promise<string>

  /**
   * Live updates: called on every change to appointments or blocks. Supabase:
   * a Realtime channel on those tables. Returns the unsubscribe function.
   */
  subscribe(listener: (change: AdminChange) => void): () => void

  /**
   * Sections this data source already supports (others show "llega pronto").
   * Undefined: every section (the demo).
   */
  available?: readonly string[]
  /**
   * Second step not set up yet: start it and return the QR code (SVG data URL)
   * and the secret to type by hand; null when the account already has it.
   */
  mfaEnrollment?(): Promise<{ qrCode: string; secret: string } | null>
  /** E-mail a link to set a new password. */
  requestPasswordReset?(email: string): Promise<void>
  /** Set the password of the signed-in account (after an invitation or reset link). */
  setPassword?(password: string): Promise<void>

  /** Demo-only helpers; the Supabase implementation leaves this undefined. */
  demo?: {
    /** Book like a customer would on the public site (to try notifications with one tab). */
    simulateOnlineBooking(): Promise<Appointment>
    users: AdminUser[]
    password: string
    /** Jump straight into a user's session (second step already passed). */
    switchTo(userId: string): Promise<AdminSession>
  }
}
