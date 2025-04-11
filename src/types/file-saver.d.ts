declare module 'file-saver' {
  function saveAs(blob: Blob, filename: string): void
  export { saveAs }
}
