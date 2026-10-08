import { onMounted, onUnmounted, type Ref } from 'vue'

export interface OutsideTapGesture {
  pointerId: number
  startX: number
  startY: number
  dragged: boolean
  scrolled: boolean
}

const OUTSIDE_TAP_DRAG_THRESHOLD_PX = 8

export const createOutsideTapGesture = (pointerId: number, clientX: number, clientY: number): OutsideTapGesture => ({
  pointerId,
  startX: clientX,
  startY: clientY,
  dragged: false,
  scrolled: false
})

export const updateOutsideTapGesture = (gesture: OutsideTapGesture, clientX: number, clientY: number) => {
  if (gesture.dragged) return gesture
  const horizontalDistance = clientX - gesture.startX
  const verticalDistance = clientY - gesture.startY

  if (Math.hypot(horizontalDistance, verticalDistance) >= OUTSIDE_TAP_DRAG_THRESHOLD_PX) {
    gesture.dragged = true
  }

  return gesture
}

export const markOutsideTapGestureScrolled = (gesture: OutsideTapGesture) => {
  gesture.scrolled = true
  return gesture
}

export const shouldCloseFromOutsideTap = (
  gesture: OutsideTapGesture,
  pointerId: number,
  releasedOutside: boolean
) => gesture.pointerId === pointerId && releasedOutside && !gesture.dragged && !gesture.scrolled

interface OutsideTapCloseOptions {
  root: Ref<HTMLElement | null>
  isOpen: () => boolean
  canClose?: () => boolean
  close: () => void
}

// Close list popovers only after a genuine outside tap, never after dragging or scrolling the page.
export const useOutsideTapClose = ({ root, isOpen, canClose = () => true, close }: OutsideTapCloseOptions) => {
  let gesture: OutsideTapGesture | null = null

  const isOutside = (target: EventTarget | null) => !target || !root.value?.contains(target as Node)

  const handlePointerDown = (event: PointerEvent) => {
    gesture = null
    if (!isOpen() || !canClose() || event.isPrimary === false || event.button !== 0 || !isOutside(event.target)) return
    gesture = createOutsideTapGesture(event.pointerId, event.clientX, event.clientY)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return
    updateOutsideTapGesture(gesture, event.clientX, event.clientY)
  }

  const handleScroll = () => {
    if (gesture) markOutsideTapGestureScrolled(gesture)
  }

  const handlePointerUp = (event: PointerEvent) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return
    updateOutsideTapGesture(gesture, event.clientX, event.clientY)
    const shouldClose = shouldCloseFromOutsideTap(gesture, event.pointerId, isOutside(event.target))
    gesture = null
    if (shouldClose && isOpen() && canClose()) close()
  }

  const handlePointerCancel = (event: PointerEvent) => {
    if (gesture?.pointerId === event.pointerId) gesture = null
  }

  // Keyboard and assistive-technology clicks do not necessarily emit pointer events.
  const handleClick = (event: MouseEvent) => {
    if (event.detail !== 0 || !isOpen() || !canClose() || !isOutside(event.target)) return
    close()
  }

  onMounted(() => {
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('pointermove', handlePointerMove, true)
    document.addEventListener('pointerup', handlePointerUp, true)
    document.addEventListener('pointercancel', handlePointerCancel, true)
    document.addEventListener('scroll', handleScroll, true)
    document.addEventListener('click', handleClick, true)
    window.addEventListener('scroll', handleScroll, true)
  })

  onUnmounted(() => {
    document.removeEventListener('pointerdown', handlePointerDown, true)
    document.removeEventListener('pointermove', handlePointerMove, true)
    document.removeEventListener('pointerup', handlePointerUp, true)
    document.removeEventListener('pointercancel', handlePointerCancel, true)
    document.removeEventListener('scroll', handleScroll, true)
    document.removeEventListener('click', handleClick, true)
    window.removeEventListener('scroll', handleScroll, true)
  })
}
