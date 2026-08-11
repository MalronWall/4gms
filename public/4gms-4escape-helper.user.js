// ==UserScript==
// @name         4GMs - Ouverture planning 4escape
// @namespace    4gms.local
// @version      0.11.0
// @description  Ouvre automatiquement le créneau ou la réservation demandé par 4GMs une fois le planning 4escape chargé.
// @match        https://*.4escape.io/admin/planning*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict'

  const url = new URL(window.location.href)
  const bookingId = url.searchParams.get('bookingId')?.trim() || ''
  const slotId = url.searchParams.get('slotId')?.trim() || ''
  const validTargetId = value => /^[a-zA-Z0-9_-]{6,}$/.test(value)
  const targetType = validTargetId(bookingId) ? 'bookingId' : validTargetId(slotId) ? 'slotId' : ''
  const targetId = targetType === 'bookingId' ? bookingId : slotId

  if (!targetType || !targetId) {
    return
  }

  const selector = targetType === 'bookingId' ? `.booking-${targetId}` : `.slot-${targetId}`
  const startedAt = Date.now()
  let observer = null
  let pollingTimer = 0
  let clickTimer = 0
  let clickAttempts = 0

  // Detect whether 4escape exposes a modal or side panel after the simulated click.
  const hasVisibleTargetPanel = () => Boolean(document.querySelector(
    '.modal.show, .modal.in, .modal[style*="display: block"], [role="dialog"].show, #side-overlay.open, #side-overlay.active'
  ))

  // Remove the temporary target only once 4escape actually opened the requested panel.
  const cleanTarget = () => {
    const cleanUrl = new URL(window.location.href)
    cleanUrl.searchParams.delete('bookingId')
    cleanUrl.searchParams.delete('slotId')
    cleanUrl.hash = ''
    window.history.replaceState({}, '', cleanUrl.toString())
  }

  // Stop every observer and timer once the panel opens or the search window expires.
  const stopWatching = () => {
    if (observer) observer.disconnect()
    if (pollingTimer) window.clearInterval(pollingTimer)
    if (clickTimer) window.clearTimeout(clickTimer)
  }

  // Prefer a visible FullCalendar event because duplicated background nodes can carry the same target class.
  const findTargetElement = () => {
    const candidates = [...document.querySelectorAll(selector)]
      .filter(element => element instanceof HTMLElement)

    return candidates.find(element =>
      element.matches('a.fc-event, a.fc-timeline-event, .booked-event, .empty-event')
      && element.getClientRects().length > 0
    ) || candidates.find(element => element.getClientRects().length > 0) || candidates[0] || null
  }

  // Dispatch both a native click and a bubbling mouse event while 4escape finishes attaching calendar handlers.
  const triggerTargetClick = element => {
    element.click()
    element.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window
    }))
  }

  // Retry the click because FullCalendar can render the node before 4escape registers its own handler.
  const clickUntilPanelOpens = targetElement => {
    if (!(targetElement instanceof HTMLElement) || hasVisibleTargetPanel()) {
      if (hasVisibleTargetPanel()) cleanTarget()
      stopWatching()
      return
    }

    clickAttempts += 1
    triggerTargetClick(targetElement)

    clickTimer = window.setTimeout(() => {
      clickTimer = 0

      if (hasVisibleTargetPanel()) {
        cleanTarget()
        stopWatching()
        return
      }

      if (clickAttempts < 20 && Date.now() - startedAt < 30000) {
        const currentElement = findTargetElement()
        if (currentElement) clickUntilPanelOpens(currentElement)
      }
    }, 500)
  }

  // Start clicking only after FullCalendar has rendered the requested target.
  const tryOpenTarget = () => {
    if (hasVisibleTargetPanel()) {
      cleanTarget()
      stopWatching()
      return true
    }

    const targetElement = findTargetElement()

    if (!targetElement) {
      return false
    }

    if (!clickTimer && clickAttempts === 0) {
      clickTimer = window.setTimeout(() => {
        clickTimer = 0
        clickUntilPanelOpens(targetElement)
      }, 350)
    }

    return true
  }

  if (!tryOpenTarget()) {
    observer = new MutationObserver(() => {
      tryOpenTarget()
    })
    observer.observe(document.documentElement, { childList: true, subtree: true })
  }

  pollingTimer = window.setInterval(() => {
    if (Date.now() - startedAt >= 30000) {
      stopWatching()
      return
    }

    tryOpenTarget()
  }, 300)
})()
