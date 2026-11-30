import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'
import {
  DEFAULT_NOTIFICATION_CLICK_PATHS,
  DEFAULT_NOTIFICATION_TEMPLATES,
  formatNotificationDate,
  formatNotificationRelativeDate,
  getNotificationTemplates,
  parseNotificationTemplate,
  parseNotificationTemplates,
  renderNotificationPath,
  renderNotificationText,
  setNotificationTemplates
} from '../src/backend/services/notificationSettings.js'
import { NOTIFICATION_TEMPLATE_VARIABLES } from '../src/backend/lib/notificationTemplate.js'
import { renderNotificationTemplateText } from '../src/frontend/notificationTemplate.js'

describe('administrator notification customization', () => {
  it('persists editable content and internal click paths with URL parameters', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-customization-'))
    const database = createDatabase(dataDir)

    try {
      expect(getNotificationTemplates(database)).toEqual(DEFAULT_NOTIFICATION_TEMPLATES)

      const saved = setNotificationTemplates(database, {
        ...DEFAULT_NOTIFICATION_TEMPLATES,
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          source: '4GMs',
          title: '{etablissement} · {statut}',
          body: '{date} · {statut_precedent} → {statut}\n{heure} · {salle} · {client} · {nb_joueurs} joueurs',
          clickPath: '/planning?locationId={location_id}&focus={cache_key}'
        },
        sessionReminder: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.sessionReminder,
          title: '{type_rappel} · {statut}'
        }
      })

      expect(saved.planningReservation.clickPath).toBe('/planning?locationId={location_id}&focus={cache_key}')
      expect(saved.sessionReminder.title).toBe('{type_rappel} · {statut}')
      expect(saved.planningClosure).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.planningClosure)
      expect(saved.planningAssignment).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.planningAssignment)
      expect(saved.planningReservation).not.toHaveProperty('actions')
      expect(saved.planningReservation).not.toHaveProperty('clickTarget')
      expect(getNotificationTemplates(database)).toEqual(saved)
      expect(renderNotificationText('{heure} · {salle} · {client} · {nb_joueurs} joueurs', {
        heure: '18h30',
        salle: 'Salle A',
        client: '',
        nb_joueurs: '5'
      })).toBe('18h30 · Salle A · 5 joueurs')
      expect(renderNotificationPath('/planning?focus={cache_key}&room={salle}', {
        cache_key: 'slot:un espace',
        salle: 'Salle & test'
      })).toBe('/planning?focus=slot%3Aun%20espace&room=Salle%20%26%20test')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('renders the same booking variables in the browser preview and the server with endif', () => {
    const body = '{{if {reference} == « ABC }} 123 »}}Référence {reference}{{else}}Standard{{endif}}'
    const variables = { reference: 'ABC }} 123' }
    const allowed = NOTIFICATION_TEMPLATE_VARIABLES.planningReservation
    expect(renderNotificationTemplateText(body, variables, allowed)).toBe('Référence ABC }} 123')
    expect(renderNotificationText(body, variables)).toBe('Référence ABC }} 123')
    expect(parseNotificationTemplate('planningReservation', {
      ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
      body: '{{if reference == “ABC”}}Référence {reference}{{/if}}'
    }).body).toBe('{{if reference == “ABC”}}Référence {reference}{{endif}}')
    expect(() => renderNotificationTemplateText('{{if reference == "ABC" ', variables, allowed)).toThrow('incomplète')
  })

  it('labels the same planning timestamp according to the recipient day boundary', () => {
    const evening = new Date('2026-10-18T20:00:00Z')
    const session = '2026-10-19 00:30:00'
    const fallback = formatNotificationDate(session)
    expect(formatNotificationRelativeDate(session, evening, 'Europe/Paris', fallback, 6)).toBe('Aujourd’hui')
    expect(formatNotificationRelativeDate(session, evening, 'Europe/Paris', fallback, 0)).toBe('Demain')
    const afterMidnight = new Date('2026-10-18T22:20:00Z')
    expect(formatNotificationRelativeDate(session, afterMidnight, 'Europe/Paris', fallback, 6)).toBe('Aujourd’hui')
    expect(formatNotificationRelativeDate('2026-10-19 07:00:00', afterMidnight, 'Europe/Paris', fallback, 6)).toBe('Demain')
  })

  it('renders mobile-friendly if/elsif/else conditions and rejects malformed semantics in previews and saves', () => {
    const conditional = '{{if statut == "Réservé"}}Confirmée à {heure}{{else}}À contrôler{{/if}}'
    expect(renderNotificationText(conditional, { statut: 'Réservé', heure: '18h30' })).toBe('Confirmée à 18h30')
    expect(renderNotificationText(conditional, { statut: 'En cours', heure: '18h30' })).toBe('À contrôler')
    expect(renderNotificationText(
      '{{if statut != "Réservé"}}{{if relative_date == "Demain"}}Demain{{else}}Plus tard{{/if}}{{else}}Confirmée{{/if}}',
      { statut: 'En cours', relative_date: 'Demain' }
    )).toBe('Demain')
    const chained = '{{if statut == "Réservé"}}Réservée{{elsif statut == "En cours"}}En cours{{elsif statut != "FERMÉ"}}Autre{{else}}Fermée{{/if}}'
    expect(renderNotificationText(chained, { statut: 'Réservé' })).toBe('Réservée')
    expect(renderNotificationText(chained, { statut: 'En cours' })).toBe('En cours')
    expect(renderNotificationText(chained, { statut: 'Non réservé' })).toBe('Autre')
    expect(renderNotificationText(chained, { statut: 'FERMÉ' })).toBe('Fermée')
    expect(renderNotificationTemplateText(chained, { statut: 'En cours' }, ['statut'])).toBe('En cours')
    const standardPrecedence = '{{if statut == "Réservé" OR statut == "En cours" AND relative_date == "Demain"}}Oui{{else}}Non{{/if}}'
    expect(renderNotificationText(standardPrecedence, { statut: 'Réservé', relative_date: 'Aujourd’hui' })).toBe('Oui')
    expect(renderNotificationText(standardPrecedence, { statut: 'En cours', relative_date: 'Demain' })).toBe('Oui')
    expect(renderNotificationText(standardPrecedence, { statut: 'En cours', relative_date: 'Aujourd’hui' })).toBe('Non')
    const grouped = '{{if (statut == "Réservé" or statut == "En cours") and relative_date == "Demain"}}Oui{{else}}Non{{/if}}'
    expect(renderNotificationText(grouped, { statut: 'Réservé', relative_date: 'Aujourd’hui' })).toBe('Non')
    expect(renderNotificationText(grouped, { statut: 'Réservé', relative_date: 'Demain' })).toBe('Oui')
    expect(renderNotificationTemplateText(grouped, { statut: 'En cours', relative_date: 'Demain' }, ['statut', 'relative_date']))
      .toBe('Oui')
    const relativeDateCopy = `{{if relative_date == "Aujourd’hui"}}Aujourd'hui à {heure}{{elsif relative_date == "Demain"}}Demain à {heure}{{else}}Le {date} à {heure}{{/if}}`
    expect(renderNotificationText(relativeDateCopy, { relative_date: 'Aujourd’hui', date: 'Dim. 11 Oct.', heure: '17h00' }))
      .toBe("Aujourd'hui à 17h00")
    expect(renderNotificationText(relativeDateCopy, { relative_date: 'Demain', date: 'Dim. 11 Oct.', heure: '17h00' }))
      .toBe('Demain à 17h00')
    expect(renderNotificationText(relativeDateCopy, { relative_date: 'Dim. 11 Oct.', date: 'Dim. 11 Oct.', heure: '17h00' }))
      .toBe('Le Dim. 11 Oct. à 17h00')
    expect(renderNotificationTemplateText(conditional, { statut: 'Réservé', heure: '18h30' }, ['statut', 'heure']))
      .toBe('Confirmée à 18h30')
    expect(() => renderNotificationTemplateText('{{if statut = "Réservé"}}Oui{{/if}}', { statut: 'Réservé' }, ['statut']))
      .toThrow('Condition invalide')
    expect(() => renderNotificationTemplateText('{{if inconnue == "x"}}Oui{{/if}}', {}, ['statut']))
      .toThrow('Variable inconnue')
    expect(() => renderNotificationTemplateText('{{if statut == "Réservé"}}Oui{{elsif inconnue == "x"}}Non{{/if}}', {}, ['statut']))
      .toThrow('Variable inconnue')
    expect(() => renderNotificationTemplateText('{{if statut == "Réservé" OR inconnue == "x"}}Oui{{/if}}', { statut: 'Réservé' }, ['statut']))
      .toThrow('Variable inconnue')
    expect(() => renderNotificationText('{{elsif statut == "Réservé"}}Oui{{/if}}', { statut: 'Réservé' }))
      .toThrow('{{elsif ...}} doit suivre')
    expect(() => renderNotificationText('{{if statut == "Réservé"}}Oui{{else}}Non{{elsif statut == "En cours"}}Peut-être{{/if}}', { statut: 'En cours' }))
      .toThrow('{{elsif ...}} doit apparaître avant {{else}}')
    expect(() => renderNotificationText('{{if (statut == "Réservé" OR statut == "En cours"}}Oui{{/if}}', { statut: 'Réservé' }))
      .toThrow('parenthèse fermante manquante')
    expect(() => renderNotificationText('{{if statut == "Réservé" AND}}Oui{{/if}}', { statut: 'Réservé' }))
      .toThrow('comparaison ou groupe')

    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-condition-validation-'))
    const database = createDatabase(dataDir)
    try {
      expect(() => setNotificationTemplates(database, {
        ...DEFAULT_NOTIFICATION_TEMPLATES,
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          body: '{{if statut == "Réservé"}}Sans fermeture'
        }
      })).toThrow('Condition incomplète')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('formats relative notification dates in the configured timezone', () => {
    const now = new Date('2026-08-24T10:00:00.000Z')
    expect(formatNotificationDate('2026-10-11 17:00:00')).toBe('Dim. 11 Oct.')
    expect(formatNotificationDate('2026-99-99')).toBe('2026-99-99')
    expect(formatNotificationRelativeDate('2026-08-24 18:30:00', now, 'Europe/Paris', 'Lun. 24 Août')).toBe('Aujourd’hui')
    expect(formatNotificationRelativeDate('2026-08-25 18:30:00', now, 'Europe/Paris', 'Mar. 25 Août')).toBe('Demain')
    expect(formatNotificationRelativeDate('2026-08-26 18:30:00', now, 'Europe/Paris', 'Mer. 26 Août')).toBe('Mer. 26 Août')
  })

  it('migrates retired click targets and silently removes legacy notification buttons', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-legacy-'))
    const database = createDatabase(dataDir)

    try {
      const saved = setNotificationTemplates(database, {
        planningReservation: {
          source: '',
          title: '{etablissement} · {statut}',
          body: '{date} à {heure}',
          requireInteraction: false,
          clickTarget: 'booking',
          actions: [
            { label: 'Ouvrir réservation', target: 'booking' },
            { label: 'Fermer', target: 'close' }
          ]
        },
        gmAlert: {
          source: '',
          title: '{etablissement} · {type}',
          body: '{salle} · {message}',
          requireInteraction: false,
          clickTarget: 'app',
          actions: [{ label: 'J’arrive', target: 'arrive' }]
        }
      })

      expect(saved.planningReservation.clickPath).toBe(DEFAULT_NOTIFICATION_CLICK_PATHS.planningReservation)
      expect(saved.gmAlert.clickPath).toBe('/planning')
      expect(saved.planningReservation).not.toHaveProperty('actions')
      expect(saved.sessionReminder).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.sessionReminder)
      expect(saved.planningClosure).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.planningClosure)
      expect(saved.planningAssignment).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.planningAssignment)
      expect(saved.gmArrival).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.gmArrival)
      expect(saved.feedback).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.feedback)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects unknown placeholders, external destinations and API paths', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-validation-'))
    const database = createDatabase(dataDir)

    try {
      expect(() => setNotificationTemplates(database, {
        ...DEFAULT_NOTIFICATION_TEMPLATES,
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          title: '{unknown}'
        }
      })).toThrow('Variable de notification inconnue')

      for (const clickPath of ['https://example.com', '//example.com/path', '/api/settings', '/%61pi/settings', '/%2561pi/settings']) {
        expect(() => setNotificationTemplates(database, {
          ...DEFAULT_NOTIFICATION_TEMPLATES,
          feedback: { ...DEFAULT_NOTIFICATION_TEMPLATES.feedback, clickPath }
        })).toThrow(/chemin/)
      }

      expect(() => setNotificationTemplates(database, {
        ...DEFAULT_NOTIFICATION_TEMPLATES,
        feedback: { ...DEFAULT_NOTIFICATION_TEMPLATES.feedback, clickPath: '/admin/feedback?id={unknown}' }
      })).toThrow('Variable de notification inconnue dans le chemin')

      expect(() => setNotificationTemplates(database, {
        ...DEFAULT_NOTIFICATION_TEMPLATES,
        feedback: { ...DEFAULT_NOTIFICATION_TEMPLATES.feedback, clickPath: '/admin/feedback?focus={cache_key}' }
      })).toThrow('Variable de notification inconnue dans le chemin')

      expect(renderNotificationPath('/%61pi/settings', {})).toBe('/')
      expect(renderNotificationPath('/%2561pi/settings', {})).toBe('/')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('builds one click-only payload and keeps reservation focus parameters resilient', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-payload-'))
    const database = createDatabase(dataDir)

    try {
      const service = new NotificationService(dataDir, database, new LogService(dataDir, database), 'mailto:test@4gms.local')
      const reminder = service.buildTemplatePayload('sessionReminder', {
        etablissement: 'Escape démo',
        type_rappel: 'Partie réservée',
        statut: 'Paiement incomplet',
        jour: 'mardi',
        date: 'Mar. 25 Août',
        relative_date: 'Demain',
        heure: '18h30',
        salle: 'Salle démo',
        client: 'Camille',
        reference: 'DEMO-123',
        nb_joueurs: '4',
        delai: '02h00',
        location_id: '7',
        cache_key: 'session test',
        booking_id: 'booking-1',
        start: '2026-08-25 18:30:00',
        end: '2026-08-25 19:30:00',
        room_id: 'room-1'
      }, { tag: 'reminder-preview' })

      expect(reminder.title).toContain('Partie réservée')
      expect(reminder).not.toHaveProperty('actions')
      expect(reminder.clickHandler).toEqual({ behavior: 'navigate', url: reminder.url })

      const desassignment = service.buildTemplatePayload('planningAssignment', {
        type_attribution: 'Désattribution',
        salle: 'Salle démo'
      }, { tag: 'desassignment-preview' })
      expect(desassignment.title).toBe('Désattribution · Salle démo')

      const sendToUser = vi.spyOn(service, 'sendToUser').mockResolvedValue(1)
      await service.sendPlanningTransition(42, 7, 'Escape démo', {
        id: 'event-1',
        cacheKey: 'cache-1',
        start: '2026-08-25 18:30:00',
        end: '2026-08-25 19:30:00',
        roomId: 'room-1',
        roomName: 'Salle démo',
        gmExternalIds: ['gm-1'],
        isBooked: true,
        playerCount: 4,
        teamCount: null,
        customerName: 'Camille',
        paymentStatus: 'paid',
        remainingDue: 0,
        amountPaid: 100,
        amountTotal: 100,
        bookingId: 'booking-1',
        bookingReference: 'DEMO-123',
        bookingSource: null
      }, 'open', 'booked')

      const focusUrl = new URL(sendToUser.mock.calls[0]?.[1].url || '/', 'https://4gms.local')
      expect(focusUrl.pathname).toBe('/planning')
      expect(focusUrl.searchParams.get('focus')).toBe('cache-1')
      expect(focusUrl.searchParams.get('focusBookingId')).toBe('booking-1')
      expect(focusUrl.searchParams.get('focusStart')).toBe('2026-08-25 18:30:00')
      expect(focusUrl.searchParams.get('focusEnd')).toBe('2026-08-25 19:30:00')
      expect(focusUrl.searchParams.get('focusRoomId')).toBe('room-1')
      expect(focusUrl.searchParams.get('focusRoomName')).toBe('Salle démo')
      expect(sendToUser.mock.calls[0]?.[1].body).toContain('Mar. 25 Août à 18h30')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('ships the requested closure and assignment wording as editable defaults', () => {
    expect(DEFAULT_NOTIFICATION_TEMPLATES.planningClosure).toMatchObject({
      title: 'Créneau {statut} · {salle}',
      body: 'Le {date} à {heure}'
    })
    expect(DEFAULT_NOTIFICATION_TEMPLATES.planningAssignment).toMatchObject({
      title: '{type_attribution} · {salle}',
      body: 'Le {date} à {heure} ·\n{client} · {nb_joueurs} joueurs\n{statut}'
    })
    expect(renderNotificationText(DEFAULT_NOTIFICATION_TEMPLATES.planningAssignment.body, {
      date: 'Lun. 24 Août',
      heure: '18h30',
      client: 'Camille MARTIN',
      nb_joueurs: '4',
      statut: 'Réservé'
    })).toBe('Le Lun. 24 Août à 18h30 ·\nCamille MARTIN · 4 joueurs\nRéservé')
  })

  it('upgrades only the former untouched closure default to the closed/open wording', () => {
    const legacyDefaults = structuredClone(DEFAULT_NOTIFICATION_TEMPLATES)
    legacyDefaults.planningClosure.title = 'Créneau fermé · {salle}'

    expect(parseNotificationTemplates(legacyDefaults).planningClosure.title).toBe('Créneau {statut} · {salle}')

    legacyDefaults.planningClosure.source = 'Personnalisé'
    expect(parseNotificationTemplates(legacyDefaults).planningClosure).toMatchObject({
      source: 'Personnalisé',
      title: 'Créneau fermé · {salle}'
    })
  })

  it('upgrades untouched assignment and reminder defaults while preserving customized content', () => {
    const legacyDefaults = structuredClone(DEFAULT_NOTIFICATION_TEMPLATES)
    legacyDefaults.planningAssignment.title = 'Attribution · {salle}'
    legacyDefaults.sessionReminder.body = 'Prépare-toi : ta prochaine game ({statut}) est le {jour} {date} à {heure}.'

    const migrated = parseNotificationTemplates(legacyDefaults)
    expect(migrated.planningAssignment.title).toBe('{type_attribution} · {salle}')
    expect(migrated.sessionReminder.body).toContain('Dans {delai}')

    const previousDefaults = structuredClone(DEFAULT_NOTIFICATION_TEMPLATES)
    previousDefaults.sessionReminder.body = 'Dans {delai}, ta prochaine game ({statut}) commence le {jour} {date} à {heure}.'
    expect(parseNotificationTemplates(previousDefaults).sessionReminder.body)
      .toBe('Dans {delai}, ta prochaine game ({statut}) commence le {date} à {heure}.')

    legacyDefaults.planningAssignment.source = 'Personnalisé'
    legacyDefaults.sessionReminder.source = 'Personnalisé'
    const customized = parseNotificationTemplates(legacyDefaults)
    expect(customized.planningAssignment.title).toBe('Attribution · {salle}')
    expect(customized.sessionReminder.body).toBe('Prépare-toi : ta prochaine game ({statut}) est le {jour} {date} à {heure}.')
  })
})
