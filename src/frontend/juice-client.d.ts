declare module 'juice/client' {
  interface JuiceClientOptions {
    applyAttributesTableElements?: boolean
    applyHeightAttributes?: boolean
    applyWidthAttributes?: boolean
    preserveFontFaces?: boolean
    preserveImportant?: boolean
    preserveKeyFrames?: boolean
    preserveMediaQueries?: boolean
    removeStyleTags?: boolean
  }

  const juice: (html: string, options?: JuiceClientOptions) => string
  export default juice
}
