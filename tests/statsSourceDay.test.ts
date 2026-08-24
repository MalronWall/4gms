import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { getFourEscapePlanningDate } from '../src/backend/services/fourEscapePlanningDate.js'
import { formatStatsSourceDay } from '../src/frontend/statsSourceDay.js'

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), 'utf8')

describe('Stats 4escape source-day indicator', () => {
  it('labels only post-midnight sessions fetched from the previous 4escape day', () => {
    const afterMidnight = '2026-08-01 00:20:00'
    const daytime = '2026-08-01 18:20:00'

    expect(formatStatsSourceDay(getFourEscapePlanningDate(afterMidnight), afterMidnight))
      .toBe('Le 31/07 sur 4escape')
    expect(formatStatsSourceDay(getFourEscapePlanningDate(daytime), daytime)).toBe('')
    expect(formatStatsSourceDay('invalid', afterMidnight)).toBe('')
  })

  it('renders the tiny outlined primary-color chip above every Stats time layout', () => {
    const view = read('src/frontend/views/StatsView.vue')
    const styles = read('src/frontend/styles.css')
    const route = read('src/backend/routes/stats.ts')

    expect(view.match(/class="stats-source-day-chip"/g)).toHaveLength(3)
    expect(view).toContain('formatStatsSourceDay(item.sourceDate, item.start)')
    expect(route).toContain('sourceDate: getFourEscapePlanningDate(item.start)')
    expect(styles).toContain('.stats-source-day-chip')
    expect(styles).toContain('border: 1px solid var(--primary)')
  })
})
