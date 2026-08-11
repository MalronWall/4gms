import patchNotesSource from '../../PATCH_NOTES.md?raw'

export interface PatchNotes {
  version: string
  date: string
  user: string[]
  admin: string[]
  technical: string[]
}

const sectionKeys = {
  'Fonctionnalités / Expérience utilisateur': 'user',
  'Fonctionnalités / Expérience Admin': 'admin',
  'Détails techniques': 'technical'
} as const

type PatchSection = keyof typeof sectionKeys

// Parse the repository patch-note file into the small structure used by the update dialog and logo tooltip.
export const parsePatchNotes = (source: string): PatchNotes => {
  const lines = source.split(/\r?\n/)
  const title = lines.find(line => /^#\s+4GMs\s+v/i.test(line))
  const dateLine = lines.find(line => /^Date\s*:/i.test(line))
  const version = title?.match(/^#\s+4GMs\s+v([^\s]+)\s*$/i)?.[1] ?? ''
  const date = dateLine?.replace(/^Date\s*:\s*/i, '').trim() ?? ''
  const sections: Record<(typeof sectionKeys)[PatchSection], string[]> = {
    user: [],
    admin: [],
    technical: []
  }
  let activeSection: (typeof sectionKeys)[PatchSection] | null = null

  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/)?.[1] as PatchSection | undefined

    if (heading && heading in sectionKeys) {
      activeSection = sectionKeys[heading]
      continue
    }

    const item = line.match(/^[-*]\s+(.+?)\s*$/)?.[1]

    if (activeSection && item) {
      sections[activeSection].push(item)
    }
  }

  return {
    version,
    date,
    ...sections
  }
}

export const currentPatchNotes = parsePatchNotes(patchNotesSource)

// Store patch-note acknowledgement per authenticated account so shared devices do not hide notes for other users.
const getSeenVersionKey = (userId: number) => `4gms-patch-notes-version:${userId}`

// Tell the shell whether the current release note still needs to be presented to this user on this device.
export const shouldShowCurrentPatchNotes = (userId: number, storage: Storage = window.localStorage) => {
  return storage.getItem(getSeenVersionKey(userId)) !== currentPatchNotes.version
}

// Mark the current release note as acknowledged only after the user closes the dialog.
export const markCurrentPatchNotesSeen = (userId: number, storage: Storage = window.localStorage) => {
  storage.setItem(getSeenVersionKey(userId), currentPatchNotes.version)
}
