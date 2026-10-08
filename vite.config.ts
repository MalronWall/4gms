import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

interface PackageMetadata {
  version: string
}

const frontendOutDir = fileURLToPath(new URL('./dist/frontend', import.meta.url))
const packageMetadata = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as PackageMetadata
const buildTimestamp = new Date().toISOString()
const serviceWorkerBuildId = buildTimestamp.replace(/[^0-9A-Za-z]/g, '')

// Inject the package version into the built service worker without duplicating it in source files.
const serviceWorkerVersionPlugin = () => ({
  name: '4gms-service-worker-version',
  apply: 'build' as const,
  writeBundle() {
    const serviceWorkerUrl = new URL('./dist/frontend/sw.js', import.meta.url)
    const serviceWorkerPath = fileURLToPath(serviceWorkerUrl)
    const publicServiceWorkerPath = fileURLToPath(new URL('./public/sw.js', import.meta.url))
    const builtSource = readFileSync(serviceWorkerPath, 'utf8')
    const source = builtSource.includes('__4GMS_VERSION__') && builtSource.includes('__4GMS_BUILD_ID__')
      ? builtSource
      : readFileSync(publicServiceWorkerPath, 'utf8')

    if (!source.includes('__4GMS_VERSION__')) {
      throw new Error('Service worker version placeholder is missing')
    }

    if (!source.includes('__4GMS_BUILD_ID__')) {
      throw new Error('Service worker build identifier placeholder is missing')
    }

    writeFileSync(
      serviceWorkerPath,
      source
        .replaceAll('__4GMS_VERSION__', packageMetadata.version)
        .replaceAll('__4GMS_BUILD_ID__', serviceWorkerBuildId)
    )
  }
})

export default defineConfig({
  root: fileURLToPath(new URL('./src/frontend', import.meta.url)),
  plugins: [vue(), serviceWorkerVersionPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(packageMetadata.version),
    __APP_BUILD_TIMESTAMP__: JSON.stringify(buildTimestamp)
  },
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  build: {
    outDir: frontendOutDir,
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
  }
})
