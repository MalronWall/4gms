const EMAIL_JUICE_OPTIONS = {
  applyAttributesTableElements: true,
  applyHeightAttributes: true,
  applyWidthAttributes: true,
  preserveFontFaces: true,
  preserveImportant: true,
  preserveKeyFrames: true,
  preserveMediaQueries: true,
  removeStyleTags: true
} as const

// Fit short emails exactly and keep unusually long templates scrollable inside a bounded preview.
export const resolveEmailPreviewFrameHeight = (contentHeight: number, viewportHeight: number) => {
  const normalizedContentHeight = Number.isFinite(contentHeight) && contentHeight > 0
    ? Math.ceil(contentHeight)
    : 1
  const normalizedViewportHeight = Number.isFinite(viewportHeight) && viewportHeight > 0
    ? viewportHeight
    : 920
  const maximumHeight = Math.min(900, Math.max(160, Math.floor(normalizedViewportHeight * 0.78)))
  return Math.min(normalizedContentHeight, maximumHeight)
}

const normalizeEmailDocument = (html: string) => {
  const document = new DOMParser().parseFromString(html, 'text/html')

  for (const main of document.querySelectorAll('main')) {
    const replacement = document.createElement('div')
    for (const attribute of [...main.attributes]) {
      replacement.setAttribute(attribute.name, attribute.value)
    }
    if (!replacement.hasAttribute('role')) replacement.setAttribute('role', 'main')
    while (main.firstChild) replacement.append(main.firstChild)
    main.replaceWith(replacement)
  }

  const body = document.body
  if (!body.querySelector(':scope > [data-4gms-email-root]')) {
    const bodyStyle = body.getAttribute('style')?.trim() || ''
    const root = document.createElement('div')
    root.setAttribute('data-4gms-email-root', '')
    root.setAttribute('style', `width: 100%; box-sizing: border-box;${bodyStyle ? ` ${bodyStyle}` : ''}`)
    while (body.firstChild) root.append(body.firstChild)
    body.append(root)
    body.setAttribute('style', 'margin: 0; padding: 0;')
  }

  return `<!doctype html>\n${document.documentElement.outerHTML}`
}

// Use Juice's browser client so the live iframe receives the same inlined CSS as the sent email.
export const prepareEmailPreviewHtml = async (html: string) => {
  const { default: juice } = await import('juice/client')
  return normalizeEmailDocument(juice(html, EMAIL_JUICE_OPTIONS))
}
