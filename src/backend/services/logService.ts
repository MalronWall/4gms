import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export type AppLogLevel = 'info' | 'ok' | 'warning' | 'error'

export interface AppLogEntry {
  timestamp: string
  level: AppLogLevel
  category: string
  message: string
  details?: Record<string, string | number | boolean | null>
}

export type LogRetentionUnit = 'minutes' | 'hours' | 'days'

export interface LogRetentionSetting {
  value: number
  unit: LogRetentionUnit
}

export const LOG_RETENTION_SETTING = 'log_retention'
export const LEGACY_LOG_RETENTION_HOURS_SETTING = 'log_retention_hours'
export const DEFAULT_LOG_RETENTION: LogRetentionSetting = { value: 1, unit: 'hours' }
export const MAX_LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

const LOG_FILE_PATTERN = /^\d{4}-\d{2}-\d{2}\.txt$/

// Format the daily log filename in the application timezone rather than the container timezone.
const formatLogDay = (date: Date, timezone: string) => {
  const formatter = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  })
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

interface ZipFileInput {
  name: string
  content: Buffer
}

// Compute a ZIP-compatible CRC32 checksum without depending on a specific Node.js minor release.
const computeCrc32 = (content: Buffer) => {
  let crc = 0xffffffff

  for (const byte of content) {
    crc ^= byte

    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }

  return (crc ^ 0xffffffff) >>> 0
}

// Encode one date into the DOS fields required by the ZIP container format.
const getDosDateTime = (date: Date) => {
  const year = Math.max(date.getFullYear(), 1980)
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { dosTime, dosDate }
}

// Build a standards-compatible uncompressed ZIP archive using only Node.js built-ins.
export const createZipArchive = (files: ZipFileInput[]) => {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let localOffset = 0
  const { dosTime, dosDate } = getDosDateTime(new Date())

  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const checksum = computeCrc32(file.content)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(file.content.length, 18)
    localHeader.writeUInt32LE(file.content.length, 22)
    localHeader.writeUInt16LE(name.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, name, file.content)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(file.content.length, 20)
    centralHeader.writeUInt32LE(file.content.length, 24)
    centralHeader.writeUInt16LE(name.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(localOffset, 42)

    centralParts.push(centralHeader, name)
    localOffset += localHeader.length + name.length + file.content.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralDirectory.length, 12)
  end.writeUInt32LE(localOffset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirectory, end])
}

// Convert a user-facing retention value and unit into milliseconds.
export const getLogRetentionMilliseconds = (setting: LogRetentionSetting) => {
  const multipliers: Record<LogRetentionUnit, number> = {
    minutes: 60 * 1000,
    hours: 60 * 60 * 1000,
    days: 24 * 60 * 60 * 1000
  }

  return setting.value * multipliers[setting.unit]
}

// Validate a retention setting while keeping the maximum bounded to seven days.
export const normalizeLogRetention = (value: unknown, unit: unknown): LogRetentionSetting => {
  const parsed = typeof value === 'number' ? value : Number(value)
  const normalizedUnit = typeof unit === 'string' ? unit as LogRetentionUnit : 'hours'

  if (!Number.isFinite(parsed) || parsed <= 0 || !['minutes', 'hours', 'days'].includes(normalizedUnit)) {
    throw new Error('Durée de conservation des logs invalide')
  }

  const normalized = {
    value: Math.round(parsed * 100) / 100,
    unit: normalizedUnit
  }

  if (getLogRetentionMilliseconds(normalized) > MAX_LOG_RETENTION_MS) {
    throw new Error('La conservation des logs ne peut pas dépasser 7 jours')
  }

  return normalized
}

// Keep log metadata deliberately small and free of arbitrary nested or sensitive values.
const sanitizeDetails = (details: AppLogEntry['details']) => {
  if (!details) {
    return undefined
  }

  const sanitized: NonNullable<AppLogEntry['details']> = {}

  for (const [key, value] of Object.entries(details)) {
    if (typeof value === 'string') {
      sanitized[key] = value.slice(0, 500)
    } else if (
      (typeof value === 'number' && Number.isFinite(value))
      || typeof value === 'boolean'
      || value === null
    ) {
      sanitized[key] = value
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : undefined
}

// Parse one JSON-line entry from a daily text log.
const parseLogLine = (line: string): AppLogEntry | null => {
  try {
    const parsed = JSON.parse(line) as Partial<AppLogEntry>

    if (
      typeof parsed.timestamp !== 'string'
      || !['info', 'ok', 'warning', 'error'].includes(String(parsed.level))
      || typeof parsed.category !== 'string'
      || typeof parsed.message !== 'string'
    ) {
      return null
    }

    return {
      timestamp: parsed.timestamp,
      level: parsed.level as AppLogLevel,
      category: parsed.category,
      message: parsed.message,
      details: parsed.details && typeof parsed.details === 'object'
        ? parsed.details as AppLogEntry['details']
        : undefined
    }
  } catch {
    return null
  }
}

// Persist, query, clean and export the short-lived application logs stored under /data/logs.
export class LogService {
  private readonly logsDir: string

  constructor(
    dataDir: string,
    private readonly database: AppDatabase,
    private readonly timezone = 'UTC'
  ) {
    this.logsDir = path.join(dataDir, 'logs')
    mkdirSync(this.logsDir, { recursive: true })
  }

  // Read the administrator-configured retention duration with legacy hour migration.
  getRetentionSetting(): LogRetentionSetting {
    const stored = getSetting(this.database, LOG_RETENTION_SETTING)

    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Partial<LogRetentionSetting>
        return normalizeLogRetention(parsed.value, parsed.unit)
      } catch {
        return DEFAULT_LOG_RETENTION
      }
    }

    const legacyHours = getSetting(this.database, LEGACY_LOG_RETENTION_HOURS_SETTING)

    if (legacyHours) {
      try {
        return normalizeLogRetention(legacyHours, 'hours')
      } catch {
        return DEFAULT_LOG_RETENTION
      }
    }

    return DEFAULT_LOG_RETENTION
  }

  // Persist a new retention duration and immediately apply it to existing files.
  setRetention(value: unknown, unit: unknown) {
    const normalized = normalizeLogRetention(value, unit)
    setSetting(this.database, LOG_RETENTION_SETTING, JSON.stringify(normalized))
    this.cleanup()
    return normalized
  }

  // Append one structured JSON line to the text file for the current application-timezone day.
  write(level: AppLogLevel, category: string, message: string, details?: AppLogEntry['details']) {
    const enrichedDetails = { ...details }
    const locationId = enrichedDetails.locationId

    if (typeof locationId === 'number' && Number.isInteger(locationId) && !enrichedDetails.escapeName) {
      const location = this.database.prepare('SELECT label FROM escape_locations WHERE id = ?').get(locationId) as { label: string } | undefined
      enrichedDetails.escapeName = location?.label || `Établissement #${locationId}`
    }

    const entry: AppLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      category: category.trim().slice(0, 80) || 'app',
      message: message.trim().slice(0, 1000),
      details: sanitizeDetails(enrichedDetails)
    }
    const filename = `${formatLogDay(new Date(entry.timestamp), this.timezone)}.txt`

    appendFileSync(path.join(this.logsDir, filename), `${JSON.stringify(entry)}\n`, 'utf8')
  }

  // Remove individual entries older than the retention cutoff, including entries inside today's file.
  cleanup(now = new Date()) {
    const cutoff = now.getTime() - getLogRetentionMilliseconds(this.getRetentionSetting())

    for (const filename of this.listLogFilenames()) {
      const filePath = path.join(this.logsDir, filename)
      const retainedLines = readFileSync(filePath, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .filter(line => {
          const entry = parseLogLine(line)
          return entry ? Date.parse(entry.timestamp) >= cutoff : false
        })

      if (retainedLines.length === 0) {
        rmSync(filePath, { force: true })
      } else {
        writeFileSync(filePath, `${retainedLines.join('\n')}\n`, 'utf8')
      }
    }
  }

  // Read every retained log entry newest-first once so pagination and category discovery share the same snapshot.
  private readAllEntries() {
    this.cleanup()
    const entries: AppLogEntry[] = []

    for (const filename of this.listLogFilenames().sort().reverse()) {
      const lines = readFileSync(path.join(this.logsDir, filename), 'utf8').split(/\r?\n/).filter(Boolean)

      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const entry = parseLogLine(lines[index] || '')
        if (entry) entries.push(entry)
      }
    }

    return entries
  }

  // Return recent log entries with optional level filters and a bounded result size.
  list(levels: AppLogLevel[] = [], limit = 500) {
    const selectedLevels = new Set(levels)
    const boundedLimit = Math.min(Math.max(Math.trunc(limit) || 500, 1), 2000)

    return this.readAllEntries()
      .filter(entry => selectedLevels.size === 0 || selectedLevels.has(entry.level))
      .slice(0, boundedLimit)
  }

  // Filter, paginate and expose existing categories for the administrator log browser.
  query(options: { levels?: AppLogLevel[]; search?: string; page?: number; pageSize?: number } = {}) {
    const allEntries = this.readAllEntries()
    const categories = [...new Set(allEntries.map(entry => entry.category))].sort((left, right) => left.localeCompare(right, 'fr'))
    const selectedLevels = new Set(options.levels ?? [])
    const search = (options.search || '').trim().toLocaleLowerCase('fr')
    const filtered = allEntries.filter(entry => {
      if (selectedLevels.size > 0 && !selectedLevels.has(entry.level)) return false
      if (!search) return true
      const haystack = `${entry.category} ${entry.message}`.toLocaleLowerCase('fr')
      return haystack.includes(search)
    })
    const pageSize = Math.min(Math.max(Math.trunc(options.pageSize || 20), 1), 200)
    const total = filtered.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(Math.max(Math.trunc(options.page || 1), 1), totalPages)
    const start = (page - 1) * pageSize

    return {
      entries: filtered.slice(start, start + pageSize),
      categories,
      page,
      pageSize,
      total,
      totalPages
    }
  }

  // Build a ZIP containing the retained daily .txt files exactly as stored on disk.
  async exportZip() {
    this.cleanup()
    const filenames = this.listLogFilenames()
    const files: ZipFileInput[] = filenames.map(filename => ({
      name: filename,
      content: Buffer.from(readFileSync(path.join(this.logsDir, filename), 'utf8'), 'utf8')
    }))

    if (files.length === 0) {
      files.push({
        name: 'README.txt',
        content: Buffer.from('Aucun log conservé au moment de l’export.\n', 'utf8')
      })
    }

    return createZipArchive(files)
  }

  // List only the expected daily text files from the logs directory.
  private listLogFilenames() {
    if (!existsSync(this.logsDir)) {
      return []
    }

    return readdirSync(this.logsDir).filter(filename => LOG_FILE_PATTERN.test(filename))
  }
}
