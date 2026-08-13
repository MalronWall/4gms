import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: ['dot'],
    silent: 'passed-only',
    diff: {
      expand: false,
      truncateThreshold: 5
    },
    onStackTrace: (_error, frame) => !frame.file.includes('/node_modules/') && !frame.file.includes('\\node_modules\\')
  }
})
