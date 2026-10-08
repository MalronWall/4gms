import { createApp } from 'vue'
import App from './App.vue'
import { registerPwaServiceWorker } from './pwa'
import './styles.css'
import { restoreThemeBackground, restoreThemePrimary } from './theme'

// Keep the installed application at a stable scale on iOS and desktop browsers.
const preventZoomGesture = (event: Event) => event.preventDefault()
const preventWheelZoom = (event: WheelEvent) => {
  if (event.ctrlKey || event.metaKey) event.preventDefault()
}
const preventKeyboardZoom = (event: KeyboardEvent) => {
  if ((event.ctrlKey || event.metaKey) && ['+', '-', '=', '0'].includes(event.key)) event.preventDefault()
}

document.addEventListener('gesturestart', preventZoomGesture, { passive: false })
document.addEventListener('gesturechange', preventZoomGesture, { passive: false })
document.addEventListener('gestureend', preventZoomGesture, { passive: false })
document.addEventListener('wheel', preventWheelZoom, { passive: false })
document.addEventListener('keydown', preventKeyboardZoom)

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
