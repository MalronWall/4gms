import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  getNotificationTemplates,
  renderNotificationText,
  setNotificationTemplates
} from '../src/backend/services/notificationSettings.js'

describe('administrator notification customization', () => {
  it('persists editable templates, action behaviors and administrator line breaks', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-customization-'))
    const database = createDatabase(dataDir)

    try {
      expect(getNotificationTemplates(database)).toEqual(DEFAULT_NOTIFICATION_TEMPLATES)

      const saved = setNotificationTemplates(database, {
        planningReservation: {
          source: '4GMs',
          title: '{etablissement} · {statut}',
          body: '{date} · {statut_precedent} → {statut}\n{heure} · {salle} · {client} · {nb_joueurs} joueurs',
          requireInteraction: false,
          clickTarget: 'booking',
          actions: [
            { label: 'Ouvrir réservation', target: 'booking' },
            { label: 'Fermer', target: 'close' }
          ]
        },
        gmAlert: {
          source: '{gm}',
          title: '{type}',
          body: '{etablissement} · {salle}\n\n{message}',
          requireInteraction: true,
          actions: [{ label: "J'arrive", target: 'arrive' }]
        },
        gmArrival: {
          source: '{gm}',
          title: "J'arrive",
          body: '{etablissement} · {salle} · {type}',
          requireInteraction: false,
          actions: [{ label: 'Fermer', target: 'close' }]
        },
        feedback: {
          source: '{email}',
          title: 'Nouveau retour',
          body: '{date}\n{message}',
          requireInteraction: false,
          actions: [{ label: 'Ouvrir 4GMs', target: 'app' }]
        }
      })

      expect(saved.planningReservation.actions).toEqual([{ label: 'Ouvrir réservation', target: 'booking' }])
      expect(saved.gmArrival.actions).toEqual([])
      expect(saved.sessionReminder).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.sessionReminder)
      expect(getNotificationTemplates(database)).toEqual(saved)
      expect(renderNotificationText('{heure} · {salle} · {client} · {nb_joueurs} joueurs', {
        heure: '18:30',
        salle: 'Salle A',
        client: '',
        nb_joueurs: '5'
      })).toBe('18:30 · Salle A · 5 joueurs')
      expect(renderNotificationText('Ligne 1\n\n{message}', {
        message: 'Ligne 2'
      })).toBe('Ligne 1\n\nLigne 2')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps legacy templates compatible and supplies newer templates automatically', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-legacy-'))
    const database = createDatabase(dataDir)

    try {
      const saved = setNotificationTemplates(database, {
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          clickTarget: 'close',
          actions: [
            { label: 'Ancien planning', target: 'planning' },
            { label: 'Ancien Fermer', target: 'close' }
          ]
        },
        gmAlert: DEFAULT_NOTIFICATION_TEMPLATES.gmAlert
      })

      expect(saved.planningReservation.actions).toEqual([{ label: 'Ancien planning', target: 'app' }])
      expect(saved.planningReservation.clickTarget).toBe('app')
      expect(saved.sessionReminder).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.sessionReminder)
      expect(saved.gmArrival).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.gmArrival)
      expect(saved.feedback).toEqual(DEFAULT_NOTIFICATION_TEMPLATES.feedback)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects unknown placeholders, recursive arrival replies and more than two notification actions', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-validation-'))
    const database = createDatabase(dataDir)

    try {
      expect(() => setNotificationTemplates(database, {
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          title: '{unknown}'
        },
        gmAlert: DEFAULT_NOTIFICATION_TEMPLATES.gmAlert,
        gmArrival: DEFAULT_NOTIFICATION_TEMPLATES.gmArrival
      })).toThrow('Variable de notification inconnue')

      expect(() => setNotificationTemplates(database, {
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          actions: [
            { label: 'A', target: 'app' },
            { label: 'B', target: 'app' },
            { label: 'C', target: 'app' }
          ]
        },
        gmAlert: DEFAULT_NOTIFICATION_TEMPLATES.gmAlert,
        gmArrival: DEFAULT_NOTIFICATION_TEMPLATES.gmArrival
      })).toThrow('Contenu de notification invalide')

      expect(() => setNotificationTemplates(database, {
        planningReservation: {
          ...DEFAULT_NOTIFICATION_TEMPLATES.planningReservation,
          actions: [{ label: "J'arrive", target: 'arrive' }]
        },
        gmAlert: DEFAULT_NOTIFICATION_TEMPLATES.gmAlert,
        gmArrival: DEFAULT_NOTIFICATION_TEMPLATES.gmArrival
      })).toThrow('Action de notification invalide')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps context-dependent preview actions inert and supports resilient booking links', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-preview-payload-'))
    const database = createDatabase(dataDir)

    try {
      const service = new NotificationService(dataDir, database, new LogService(dataDir, database), 'mailto:test@4gms.local')
      const payload = service.buildTemplatePayload('gmAlert', {
        etablissement: 'Escape démo',
        type: 'Alerte test',
        salle: 'Salle démo',
        gm: 'GM démo',
        message: 'Aperçu'
      }, {
        tag: 'preview-test',
        previewActions: true
      }, {
        ...DEFAULT_NOTIFICATION_TEMPLATES.gmAlert,
        clickTarget: 'app',
        actions: [{ label: "J'arrive", target: 'arrive' }]
      })

      expect(payload.clickHandler).toEqual(expect.objectContaining({ behavior: 'navigate' }))
      expect(payload.actions).toEqual([
        expect.objectContaining({ action: 'arrive:gmAlert:0', behavior: 'close' })
      ])

      const reminder = service.buildTemplatePayload('sessionReminder', {
        etablissement: 'Escape démo',
        jour: 'mardi',
        date: '25/08',
        heure: '18:30',
        salle: 'Salle démo',
        client: 'Camille',
        reference: 'DEMO-123',
        nb_joueurs: '4',
        delai: '02:00'
      }, {
        tag: 'reminder-preview',
        bookingUrl: '/?tab=planning&focus=session-test'
      })

      expect(reminder.clickHandler).toEqual(expect.objectContaining({
        behavior: 'navigate',
        url: '/?tab=planning&focus=session-test'
      }))
      expect(reminder.actions).toEqual([
        expect.objectContaining({ action: 'booking:sessionReminder:0', behavior: 'navigate' })
      ])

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

      expect(sendToUser).toHaveBeenCalledOnce()
      expect(sendToUser.mock.calls[0]?.[0]).toBe(42)
      const focusUrl = new URL(sendToUser.mock.calls[0]?.[1].url || '/', 'https://4gms.local')
      expect(focusUrl.searchParams.get('focus')).toBe('cache-1')
      expect(focusUrl.searchParams.get('focusBookingId')).toBe('booking-1')
      expect(focusUrl.searchParams.get('focusStart')).toBe('2026-08-25 18:30:00')
      expect(focusUrl.searchParams.get('focusEnd')).toBe('2026-08-25 19:30:00')
      expect(focusUrl.searchParams.get('focusRoomId')).toBe('room-1')
      expect(focusUrl.searchParams.get('focusRoomName')).toBe('Salle démo')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
