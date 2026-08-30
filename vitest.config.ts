import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Authentication scenarios perform several intentionally expensive scrypt
    // operations. Under full-suite parallelism they can exceed Vitest's 5 s
    // default and start tearing down SQLite while the request is still active.
    testTimeout: 15_000,
    reporters: ['dot'],
    silent: 'passed-only',
    diff: {
      expand: false,
      truncateThreshold: 5
    },
    onStackTrace: (_error, frame) => !frame.file.includes('/node_modules/') && !frame.file.includes('\\node_modules\\')
  }
})
