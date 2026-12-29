export interface AuthenticatedUser {
  id: number
  email: string
  isAdmin: boolean
  isImpersonating: boolean
  isFreshPreview: boolean
}

export interface EscapePremise {
  id: string
  name: string
}

export interface EscapeLocation {
  id: number
  label: string
  baseUrl: string
  premises: EscapePremise[]
  lastConnectionTestAt: string | null
  lastConnectionOk: boolean | null
  lastMembersSyncAt: string | null
  lastMembersSyncError: string | null
  lastPlanningSyncAt: string | null
  lastPlanningSyncError: string | null
  planningRangeStart: string | null
  planningRangeEnd: string | null
  createdAt: string
  updatedAt: string
}

export interface EscapeCredentials {
  username: string
  password: string
}

export interface GmMember {
  externalId: string
  name: string
  color?: string | null
  mobilePhone?: string | null
}

export interface AdminUserProfile {
  locationId: number
  gmExternalId: string
  gmName: string | null
  verifiedAt: string | null
}

export interface AdminPushDevice {
  expiresAt?: string | null
  label: string
  updatedAt: string
}

export type SessionReminderTarget = 'on_call' | 'booked'

export interface SessionReminderPreference {
  target: SessionReminderTarget
  leadMinutes: number
}

export interface AdminUserNotificationPreference {
  locationId: number
  reservationEnabled: boolean
  reservationBookedEnabled: boolean
  reservationCancellationEnabled: boolean
  reservationAnonymousEnabled: boolean
  reservationUnfinalizedEnabled: boolean
  reservationClosureEnabled: boolean
  sessionReminderEnabled: boolean
  sessionReminderLeadMinutes: number
  sessionReminders: SessionReminderPreference[]
  alertsOnShiftEnabled: boolean
  supportAlertEnabled: boolean
  supportDays: string[]
}

export interface AdminUser {
  id: number
  email: string
  isAdmin: boolean
  createdAt: string
  lastLoginAt: string | null
  profiles: AdminUserProfile[]
  affiliationLocationIds: number[]
  notificationLocationIds: number[]
  notificationPreferences: AdminUserNotificationPreference[]
  pushDevices: AdminPushDevice[]
}

export type NotificationHistoryDirection = 'sent' | 'received'
export type NotificationHistoryStatus = 'ok' | 'error'
export type NotificationHistoryDeviceStatus = 'accepted' | 'expired' | 'failed'

export interface AdminNotificationHistoryDevice {
  label: string
  status: NotificationHistoryDeviceStatus
  statusCode: number | null
  message: string | null
}

export interface AdminNotificationHistoryRecipient {
  userId: number
  email: string
  status: NotificationHistoryStatus
  errorMessage: string | null
  devices: AdminNotificationHistoryDevice[] | null
}

export interface AdminNotificationHistoryEntry {
  id: number
  userId: number
  userEmail: string
  direction: NotificationHistoryDirection
  status: NotificationHistoryStatus
  counterpartUserId: number | null
  counterpartEmail: string | null
  recipients: AdminNotificationHistoryRecipient[]
  devices: AdminNotificationHistoryDevice[] | null
  title: string
  body: string
  errorMessage: string | null
  isRetry: boolean
  createdAt: string
}

export type PlanningPaymentStatus = 'paid' | 'unpaid' | 'unknown' | 'not_applicable'

export interface PlanningOrderComment {
  author: string
  createdAt: string | null
  content: string
}

export interface PlanningItem {
  isQuote?: boolean
  roomOrder?: number
  premiseName?: string
  id: string
  cacheKey: string
  start: string
  end: string | null
  roomId: string | null
  roomName: string
  gmExternalIds: string[]
  isBooked: boolean
  playerCount: number | null
  teamCount: number | null
  customerName: string | null
  phoneNumber?: string | null
  customerEmail?: string | null
  bookingObservation?: string | null
  clientObservation?: string | null
  orderId?: string | null
  orderComments?: PlanningOrderComment[]
  observations?: string | null
  paymentStatus: PlanningPaymentStatus
  remainingDue: number | null
  amountPaid: number | null
  amountTotal: number | null
  bookingId: string | null
  bookingReference: string | null
  bookingSource: string | null
  availableOnCall?: boolean
  isSessionRecorded?: boolean | null
  sessionStatus?: string | null
  iconUrls?: string[]
  groupPhotoUrl?: string | null
  isClosing?: boolean
}

export type PlanningViewMode = 'cards' | 'table' | 'timeline'

export type PlanningField =
  | 'date'
  | 'start'
  | 'end'
  | 'room'
  | 'status'
  | 'players'
  | 'customer'
  | 'phone'
  | 'email'
  | 'icons'
  | 'comments'
  | 'onCall'
  | 'launchCountdown'
  | 'remainingCountdown'
  | 'payment'
  | 'reservedCount'
  | 'dayTimeRange'

export type ThemePrimaryColor = 'red' | 'purple' | 'orange' | 'green' | 'blue'
export type ThemeBackground = 'dark' | 'gray' | 'light'

export interface UserPlanningPreferences {
  view: PlanningViewMode
  fields: PlanningField[]
  dayStartHour: 0 | 6
  reservedOnly: boolean
  hidePast: boolean
  locationOrder: number[]
}

export interface AvailabilityCatalogOption {
  id: string
  reference: string
  name: string
  color: string | null
}

export interface AvailabilityCatalog {
  tasks: AvailabilityCatalogOption[]
  statuses: AvailabilityCatalogOption[]
  updatedAt: string | null
  lastError: string | null
}

export interface AvailabilitySlot {
  slotId: string
  startsOn: string
  endsOn: string
  taskId: string
  accountStatus: string
  observations: string
}


export interface UserThemePreferences {
  primaryColor: ThemePrimaryColor
  background: ThemeBackground
}
