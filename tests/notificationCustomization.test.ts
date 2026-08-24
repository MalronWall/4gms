import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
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
          actions: [{ label: 'Ancien planning', target: 'planning' }]
        },
        gmAlert: DEFAULT_NOTIFICATION_TEMPLATES.gmAlert
      })

      expect(saved.planningReservation.actions).toEqual([{ label: 'Ancien planning', target: 'app' }])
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
            { label: 'B', target: 'close' },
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

  it('builds safe preview actions and stable close-prefixed identifiers', () => {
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
        clickTarget: 'close',
        actions: [
          { label: "J'arrive", target: 'arrive' },
          { label: 'Fermer', target: 'close' }
        ]
      })

      expect(payload.clickHandler).toEqual(expect.objectContaining({ behavior: 'close' }))
      expect(payload.actions).toEqual([
        expect.objectContaining({ action: 'arrive:gmAlert:0', behavior: 'close' }),
        expect.objectContaining({ action: 'close:gmAlert:1', behavior: 'close' })
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
