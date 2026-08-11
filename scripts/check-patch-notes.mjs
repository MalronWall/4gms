import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(path, 'utf8')
const packageJson = JSON.parse(read('package.json'))
const patchNotes = read('PATCH_NOTES.md')
const versionMatch = patchNotes.match(/^#\s+4GMs\s+v([^\s]+)\s*$/m)
const dateMatch = patchNotes.match(/^Date\s*:\s*(\d{2}\/\d{2}\/\d{4})\s*$/m)
const currentVersion = packageJson.version
const patchVersion = versionMatch?.[1] ?? ''

if (!patchVersion) {
  console.error('PATCH_NOTES.md must start with a header like "# 4GMs v1.2.3".')
  process.exit(1)
}

if (patchVersion !== currentVersion) {
  console.error(`PATCH_NOTES.md targets v${patchVersion}, but package.json is v${currentVersion}.`)
  process.exit(1)
}

if (!dateMatch) {
  console.error('PATCH_NOTES.md must contain a release date formatted as "Date : dd/mm/yyyy".')
  process.exit(1)
}

const requiredSections = ['Fonctionnalités / Expérience utilisateur', 'Fonctionnalités / Expérience Admin', 'Détails techniques']
for (const section of requiredSections) {
  if (!patchNotes.includes(`## ${section}`)) {
    console.error(`PATCH_NOTES.md is missing the "${section}" section.`)
    process.exit(1)
  }
}


const comparablePatchContent = source => source
  .replace(/^#\s+4GMs\s+v[^\n]+$/m, '')
  .replace(/^Date\s*:\s*[^\n]+$/m, '')
  .trim()

const readGitFile = (revision, path) => {
  try {
    return execFileSync('git', ['show', `${revision}:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

const headPackageSource = readGitFile('HEAD', 'package.json')
const comparisonRevision = headPackageSource && JSON.parse(headPackageSource).version === currentVersion ? 'HEAD^' : 'HEAD'
const previousPackageSource = readGitFile(comparisonRevision, 'package.json')
const previousPatchNotes = readGitFile(comparisonRevision, 'PATCH_NOTES.md')

if (previousPackageSource) {
  const previousVersion = JSON.parse(previousPackageSource).version

  if (previousVersion !== currentVersion) {
    if (previousPatchNotes === patchNotes) {
      console.error(`Version changed from ${previousVersion} to ${currentVersion}, but PATCH_NOTES.md did not change.`)
      process.exit(1)
    }

    if (previousPatchNotes && comparablePatchContent(previousPatchNotes) === comparablePatchContent(patchNotes)) {
      console.error(`Version changed from ${previousVersion} to ${currentVersion}, but the patch-note content is identical to the previous release.`)
      process.exit(1)
    }

    if (previousPatchNotes) {
      const previousPatchVersion = previousPatchNotes.match(/^#\s+4GMs\s+v([^\s]+)\s*$/m)?.[1] ?? ''

      if (previousPatchVersion === patchVersion) {
        console.error(`PATCH_NOTES.md still uses the previous patch-note version v${previousPatchVersion}.`)
        process.exit(1)
      }
    }
  }
}

console.log(`Patch notes v${patchVersion} are valid.`)
