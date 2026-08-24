import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')

describe('v1.0.5 planning booking metadata', () => {
  it('offers booking icons and comments as optional planning fields', () => {
    const preferences = read('src/frontend/planningPreferences.ts')
    const settingsRoute = read('src/backend/routes/settings.ts')
    const database = read('src/backend/lib/database.ts')

    expect(preferences).toContain("{ value: 'icons', label: 'Icônes associées' }")
    expect(preferences).toContain("{ value: 'comments', label: 'Commentaire' }")
    expect(settingsRoute).toContain("'icons'")
    expect(settingsRoute).toContain("'comments'")
    expect(database).toContain("['observations', 'TEXT']")
    expect(database).toContain("['icon_urls_json', \"TEXT NOT NULL DEFAULT '[]'\"]")
  })

  it('keeps icons immediately before comments and forces comments onto their own line', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain("if (visibleFieldSet.value.has('icons')) trailingFields.push('icons')")
    expect(planning).toContain("if (visibleFieldSet.value.has('comments')) trailingFields.push('comments')")
    expect(planning).toContain("field !== 'icons' || item.iconUrls?.length")
    expect(planning).toContain("visibleFieldSet.has('comments') && item.observations")
    expect(planning).toContain('class=\"planning-comment-row\"')
    expect(planning).toContain('class=\"planning-comment-line timeline-comment-line\"')
    expect(styles).toContain('.planning-comment-field')
    expect(styles).toContain('grid-column: 1 / -1')
  })

  it('extracts observations from the booking object and reuses the booking image URLs', () => {
    const fourEscape = read('src/backend/services/fourEscapeClient.ts')

    expect(fourEscape).toContain('collectBookingComments(booking.observations')
    expect(fourEscape).toContain('return `- ${hour} ${entry.content}`')
    expect(fourEscape).toContain('observations: extractBookingObservations(rawEvent, isBooked, timezone)')
    expect(fourEscape).toContain('iconUrls: extractIconUrls(rawEvent)')
  })
})
