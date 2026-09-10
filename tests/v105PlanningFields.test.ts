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
    expect(database).toContain("['order_comments_json', \"TEXT NOT NULL DEFAULT '[]'\"]")
    expect(database).toContain("['icon_urls_json', \"TEXT NOT NULL DEFAULT '[]'\"]")
  })

  it('keeps icons immediately before comments and forces comments onto their own line', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain("if (visibleFieldSet.value.has('icons')) trailingFields.push('icons')")
    expect(planning).toContain("if (visibleFieldSet.value.has('comments')) trailingFields.push('comments')")
    expect(planning).toContain("field !== 'icons' || item.iconUrls?.length")
    expect(planning).toContain("visibleFieldSet.has('comments') && item.observations")
    expect(planning).toContain('class=\"planning-comment-row')
    expect(planning).toContain('class=\"planning-comment-line timeline-comment-line\"')
    expect(styles).toContain('.planning-comment-field')
    expect(styles).toContain('grid-column: 1 / -1')
  })

  it('separates booking, customer and order comments while reusing booking image URLs', () => {
    const fourEscape = read('src/backend/services/fourEscapeClient.ts')

    expect(fourEscape).toContain('booking?.observations')
    expect(fourEscape).toContain("'public_observations'")
    expect(fourEscape).toContain('parseOrderCommentsTemplate')
    expect(fourEscape).toContain('observations: formatPlanningComments(bookingObservation, clientObservation)')
    expect(fourEscape).toContain('const iconUrls = extractIconUrls(rawEvent)')
    expect(fourEscape).toContain("const attachments = booking?.attachments")
    expect(fourEscape).toContain('groupPhotoUrl: extractGroupPhotoUrl(rawEvent)')
    expect(fourEscape).toContain('c_scale,w_400,q_80')
  })
})
