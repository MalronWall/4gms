import { createApp } from 'vue'
import App from './App.vue'
import { registerPwaServiceWorker } from './pwa'
import './styles.css'
import { restoreThemeBackground, restoreThemePrimary } from './theme'

// Register the application shell.
restoreThemePrimary()
restoreThemeBackground()
createApp(App).mount('#app')

// Register the PWA service worker and check for updates after the interface is mounted.
window.addEventListener('load', () => {
  void registerPwaServiceWorker().catch(error => {
    console.error('Service worker registration failed', error)
  })
})
