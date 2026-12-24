import { composeReactEmail } from '@react-email/editor/core'
import { StarterKit } from '@react-email/editor/extensions'
import { EditorContent, useEditor } from '@tiptap/react'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { type Api, askUrl, type Command, Frame } from './shared'

// The lightest way into the package: its schema and its email serialiser, without its EmailEditor UI.
function Composer({ ready }: { ready: (api: Api) => void }) {
  const editor = useEditor({ extensions: [StarterKit.configure()] })

  useEffect(() => {
    if (editor) ready({ getHTML: async () => (await composeReactEmail({ editor })).html })
  }, [editor, ready])

  const run = (command: Command) => {
    const chain = editor.chain().focus()
    if (command === 'bold') chain.toggleBold().run()
    else if (command === 'italic') chain.toggleItalic().run()
    else if (command === 'bullet') chain.toggleBulletList().run()
    else if (command === 'ordered') chain.toggleOrderedList().run()
    else if (command === 'quote') chain.toggleBlockquote().run()
    else {
      const href = askUrl()
      if (href) editor.chain().focus().setLink({ href }).run()
    }
  }

  return (
    <Frame run={run}>
      <EditorContent editor={editor} />
    </Frame>
  )
}

export const mount = (element: Element, ready: (api: Api) => void) => createRoot(element).render(<Composer ready={ready} />)
