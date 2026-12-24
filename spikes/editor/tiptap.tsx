import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { type Api, askUrl, type Command, Frame } from './shared'

function Composer({ ready }: { ready: (api: Api) => void }) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        horizontalRule: false,
        trailingNode: false,
        link: { openOnClick: false, HTMLAttributes: { target: null, rel: null, class: null } },
      }),
    ],
  })

  useEffect(() => {
    if (editor) ready({ getHTML: async () => editor.getHTML() })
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
