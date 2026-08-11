import type { GmMember } from '../types.js'

// Normalize a Game Master name so equivalent display forms can share planning aliases.
export const normalizeGmName = (name: string) => name
  .normalize('NFD')
  .replace(/\p{Diacritic}/gu, '')
  .toLocaleLowerCase('fr')
  .match(/[a-z0-9]+/g)
  ?.sort()
  .join(' ') || ''

// Resolve every external account ID representing the same named Game Master.
export const resolveGmExternalIds = (members: GmMember[], selectedExternalId: string) => {
  const selectedMember = members.find(member => member.externalId === selectedExternalId)

  if (!selectedMember) {
    return [selectedExternalId]
  }

  const normalizedName = normalizeGmName(selectedMember.name)
  const aliases = members
    .filter(member => normalizeGmName(member.name) === normalizedName)
    .map(member => member.externalId)

  return aliases.length > 0 ? [...new Set(aliases)] : [selectedExternalId]
}
