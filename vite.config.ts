/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: fileURLToPath(new URL('./src/frontend', import.meta.url)),
  plugins: [vue()],
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  build: {
    outDir: fileURLToPath(new URL('./dist/frontend', import.meta.url)),
    emptyOutDir: true
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '^/api/': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false
      }
    }
  },
  test: {
    // Keep local checks compact while retaining the details needed to diagnose failed tests.
    reporters: ['dot'],
    diff: {
      expand: false,
      truncateThreshold: 8
    }
  }
})
