declare module 'react-copy-to-clipboard' {
  import { ComponentProps } from 'react'
  interface CopyToClipboardProps extends ComponentProps<'button'> {
    text: string
    onCopy?: (text: string, result: boolean) => void
  }
  const CopyToClipboard: React.FC<CopyToClipboardProps>
  export { CopyToClipboard }
}