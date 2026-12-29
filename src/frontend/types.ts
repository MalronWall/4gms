export interface User {
  id: number
  email: string
  isAdmin: boolean
  isImpersonating?: boolean
  isFreshPreview?: boolean
}

export interface GmMember {
  externalId: string
  name: string
  color?: string | null
  mobilePhone?: string | null
}

export interface Premise {
  id: string
  name: string
}

export interface PlanningLocation {
  id: number
  label: string
  baseUrl: string
  premises: Premise[]
  gms: GmMember[]
  selectedGmId: string | null
  verifiedAt: string | null
  hasStoredCredentials: boolean
  lastSyncAt: string | null
  lastSyncError: string | null
}

export interface AdminLocation {
  id: number
  label: string
  baseUrl: string
  premises: Premise[]
  usernameHint: string
  premiseCount: number
  gmCount: number
  hasRegistrationCode: boolean
  registrationCode: string | null
  lastConnectionTestAt: string | null
  lastConnectionOk: boolean | null
  lastMembersSyncAt: string | null
  lastMembersSyncError: string | null
  lastPlanningSyncAt: string | null
  lastPlanningSyncError: string | null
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
  isCurrent: boolean
}

export interface AdminUserLocation {
  id: number
  label: string
  gms: GmMember[]
}

export type EmailDeliveryMethod = 'smtp'

export interface AdminEmailDeliverySettings {
  method: EmailDeliveryMethod
  fromName: string
  fromAddress: string
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  hasSmtpPassword: boolean
}

export interface AdminEmailTemplate {
  subject: string
  html: string
}

export interface AdminEmailTemplateVariable {
  key: string
  label: string
  example: string
}

export interface AdminEmailConfiguration {
  delivery: AdminEmailDeliverySettings
  templates: { passwordReset: AdminEmailTemplate }
  defaultTemplates: { passwordReset: AdminEmailTemplate }
  variables: AdminEmailTemplateVariable[]
  sampleVariables: Record<string, string>
  preview: AdminEmailTemplate
}

export interface AdminEmailConfigurationResponse extends AdminEmailConfiguration {
  recipients: Array<{ id: number; email: string; isCurrent: boolean }>
}

export interface AdminExternalApiRoute {
  key: string
  name: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  description: string
  authentication: string
}

export interface AdminExternalApiLocation {
  id: number
  label: string
  gms: GmMember[]
  selectedGmId: string | null
  months: string[]
}

export interface AdminExternalApiResponse {
  apiKey: string
  routes: AdminExternalApiRoute[]
  locations: AdminExternalApiLocation[]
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
  startInstant?: string | null
  endInstant?: string | null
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
  iconUrls?: string[]
  paymentStatus: 'paid' | 'unpaid' | 'unknown' | 'not_applicable'
  remainingDue: number | null
  amountPaid: number | null
  amountTotal: number | null
  bookingId: string | null
  bookingReference: string | null
  bookingSource: string | null
  availableOnCall?: boolean
  isSessionRecorded?: boolean | null
  sessionStatus?: string | null
  groupPhotoUrl?: string | null
  isClosing?: boolean
  isNotificationTombstone?: boolean
}

export type FullPlanningScheduleSource = 'planning-cache' | 'stats' | '4escape'

export interface FullPlanningScheduleProbeResponse {
  dayKey: string
  dayStartHour: 0 | 6
  source: FullPlanningScheduleSource
  requiresRemoteFetch: boolean
  planningSyncedAt: string | null
}

export interface PlanningDisplayOptions { places: string[]; alphabetical: boolean; quotes: boolean }

export interface FullPlanningScheduleResponse {
  receivedAt?: number
  dayKey: string
  dayStartHour: 0 | 6
  source: FullPlanningScheduleSource
  items: PlanningItem[]
  gms: GmMember[]
  currentLocalTimestamp: string
  lastSyncAt: string | null
  lastSyncError: string | null
  planningSyncedAt: string | null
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

export interface AvailabilitySlot {
  slotId: string
  startsOn: string
  endsOn: string
  taskId: string
  accountStatus: string
  observations: string
}

export interface AvailabilityResponse {
  date: string
  gmName: string
  slot: AvailabilitySlot | null
  catalog: {
    tasks: AvailabilityCatalogOption[]
    statuses: AvailabilityCatalogOption[]
    updatedAt: string | null
  }
}

export type AdminOtherSyncUnit = 'months' | 'weeks' | 'days' | 'hours' | 'minutes' | 'cron'
export type AdminOtherSyncWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface AdminOtherSyncSchedule {
  unit: AdminOtherSyncUnit
  every: number
  dayOfMonth: number
  weekday: AdminOtherSyncWeekday
  time: string
  cron: string
}

export interface AdminOtherSyncScope {
  kind: 'pastDays' | 'calendarWeeks'
  label: string
  unit: 'days' | 'weeks'
  value: number
  defaultValue: number
  min: number
  max: number
}

export interface AdminOtherSyncSetting {
  key: 'planningToday' | 'planning' | 'stats' | 'gmMembers' | 'availabilityCatalog'
  label: string
  description: string
  schedule: AdminOtherSyncSchedule
  defaultSchedule: AdminOtherSyncSchedule
  scope: AdminOtherSyncScope | null
}


export interface SettingsLocation {
  id: number
  label: string
  gms: GmMember[]
  selectedGmId: string | null
  verifiedAt: string | null
  notificationsEnabled: boolean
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
  hasStoredCredentials: boolean
}

export type ThemePrimaryColor = 'red' | 'purple' | 'orange' | 'green' | 'blue'
export type ThemeBackground = 'dark' | 'gray' | 'light'
export interface NotificationTemplate {
  source: string
  title: string
  body: string
  requireInteraction: boolean
  clickPath: string
}

export interface NotificationTemplates {
  planningReservation: NotificationTemplate
  planningClosure: NotificationTemplate
  planningAssignment: NotificationTemplate
  sessionReminder: NotificationTemplate
  gmAlert: NotificationTemplate
  gmArrival: NotificationTemplate
  feedback: NotificationTemplate
}

export interface AppSettingsResponse {
  planning: UserPlanningPreferences
  theme: {
    primaryColor: ThemePrimaryColor
    background: ThemeBackground
  }
  locations: SettingsLocation[]
  admin: null | {
    planningSyncIntervalMinutes: number
    statsSyncIntervalMinutes: number
    syncIntervalSuggestions: number[]
    otherSyncs: AdminOtherSyncSetting[]
    notificationTemplates: NotificationTemplates
  }
}

export type AppLogLevel = 'info' | 'ok' | 'warning' | 'error'
export type LogRetentionUnit = 'minutes' | 'hours' | 'days'

export interface AppLogEntry {
  timestamp: string
  level: AppLogLevel
  category: string
  message: string
  details?: Record<string, string | number | boolean | null>
}

export type FeedbackStatus = 'pending' | 'backlog' | 'to_check' | 'in_progress' | 'resolved'

export interface FeedbackEntry {
  id: number
  userId: number
  email: string
  title: string | null
  message: string
  status: FeedbackStatus
  createdAt: string
  updatedAt: string
}
