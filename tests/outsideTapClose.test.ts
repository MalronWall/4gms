import { describe, expect, it } from 'vitest'
import {
  createOutsideTapGesture,
  markOutsideTapGestureScrolled,
  shouldCloseFromOutsideTap,
  updateOutsideTapGesture
} from '../src/frontend/useOutsideTapClose.js'

describe('outside selector tap detection', () => {
  it('closes after a stationary primary pointer is released outside', () => {
    const gesture = createOutsideTapGesture(7, 120, 240)
    updateOutsideTapGesture(gesture, 124, 243)

    expect(shouldCloseFromOutsideTap(gesture, 7, true)).toBe(true)
  })

  it('keeps the selector open after dragging or scrolling outside', () => {
    const draggedGesture = createOutsideTapGesture(8, 100, 200)
    updateOutsideTapGesture(draggedGesture, 100, 220)
    expect(shouldCloseFromOutsideTap(draggedGesture, 8, true)).toBe(false)

    const scrolledGesture = createOutsideTapGesture(9, 100, 200)
    markOutsideTapGestureScrolled(scrolledGesture)
    expect(shouldCloseFromOutsideTap(scrolledGesture, 9, true)).toBe(false)
  })

  it('ignores releases inside the selector or from another pointer', () => {
    const gesture = createOutsideTapGesture(10, 100, 200)

    expect(shouldCloseFromOutsideTap(gesture, 10, false)).toBe(false)
    expect(shouldCloseFromOutsideTap(gesture, 11, true)).toBe(false)
  })
})
