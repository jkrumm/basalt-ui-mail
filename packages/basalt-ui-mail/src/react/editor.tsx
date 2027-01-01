/**
 * The mail editor (Tiptap, docs/spikes/editor.md) with its formatting bar. A lazy chunk of `Composer`: nothing else
 * may import it statically. It is uncontrolled: `initialHtml` is read once, a new `key` loads other content.
 */
import { useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { Editor } from '@tiptap/core'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Italic, Link, List, ListOrdered, TextQuote } from 'lucide-react'
import { Button } from 'basalt-ui/ui/button'
import { Input } from 'basalt-ui/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from 'basalt-ui/ui/popover'
import { Toolbar, ToolbarButton } from 'basalt-ui/ui/toolbar'
import { Tooltip } from 'basalt-ui/ui/tooltip'
import { serialise, toText } from './editor-html.js'

export type EditorProps = {
  initialHtml: string
  /** The accessible name of the text box, also its placeholder. */
  label: string
  /** The mail subset of what was typed, and its plain text; both empty for an empty box. */
  onChange: (html: string, text: string) => void
  /** Draws the formatting bar. */
  toolbar: boolean
  /** Takes focus at the end of the text once it is drawn. */
  autoFocus: boolean
}

type Mark = { label: string; icon: typeof Bold; active: string; run: (editor: Editor) => void }

const MARKS: Mark[] = [
  { label: 'Bold', icon: Bold, active: 'bold', run: (e) => e.chain().focus().toggleBold().run() },
  {
    label: 'Italic',
    icon: Italic,
    active: 'italic',
    run: (e) => e.chain().focus().toggleItalic().run(),
  },
  {
    label: 'Bulleted list',
    icon: List,
    active: 'bulletList',
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    label: 'Numbered list',
    icon: ListOrdered,
    active: 'orderedList',
    run: (e) => e.chain().focus().toggleOrderedList().run(),
  },
  {
    label: 'Quote',
    icon: TextQuote,
    active: 'blockquote',
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
]

const HREF = /^(https?:|mailto:|tel:)/i

function LinkButton({ editor }: { editor: Editor }): ReactElement {
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const apply = (): void => {
    const value = input.current?.value.trim() ?? ''
    const href = value === '' || HREF.test(value) ? value : `https://${value}`
    const chain = editor.chain().focus()
    if (href === '') chain.unsetLink().run()
    else if (editor.state.selection.empty) {
      const marks = [{ type: 'link', attrs: { href } }]
      chain.insertContent({ type: 'text', text: value, marks }).run()
    } else chain.setLink({ href }).run()
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<ToolbarButton variant="ghost" size="sm" shape="icon" aria-label="Link" />}
      >
        <Link />
      </PopoverTrigger>
      <PopoverContent aria-label="Link address" className="w-72">
        <div className="flex items-center gap-2 p-3">
          <Input
            aria-label="Link address"
            placeholder="https://"
            inputMode="url"
            autoComplete="url"
            ref={input}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) {
                return
              }
              event.preventDefault()
              apply()
            }}
          />
          <Button size="sm" onClick={apply}>
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function FormatBar({ editor }: { editor: Editor }): ReactElement {
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => MARKS.map((mark) => current.isActive(mark.active)),
  })
  return (
    <Toolbar aria-label="Formatting">
      {MARKS.map((mark, index) => (
        <Tooltip key={mark.label} label={mark.label}>
          <ToolbarButton
            variant={active[index] ? 'secondary' : 'ghost'}
            size="sm"
            shape="icon"
            aria-label={mark.label}
            aria-pressed={active[index]}
            onClick={() => mark.run(editor)}
          >
            <mark.icon />
          </ToolbarButton>
        </Tooltip>
      ))}
      <LinkButton editor={editor} />
    </Toolbar>
  )
}

export function MailEditor({
  initialHtml,
  label,
  onChange,
  toolbar,
  autoFocus,
}: EditorProps): ReactElement {
  const editor = useEditor({
    autofocus: autoFocus ? 'end' : false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        horizontalRule: false,
        trailingNode: false,
        link: { openOnClick: false, HTMLAttributes: { target: null, rel: null, class: null } },
      }),
    ],
    content: serialise(initialHtml),
    editorProps: {
      attributes: {
        class: 'mail-prose',
        'aria-label': label,
        role: 'textbox',
        'aria-multiline': 'true',
      },
    },
    onUpdate: ({ editor: current }) => {
      const html = serialise(current.getHTML())
      const text = toText(html)
      onChange(text === '' ? '' : html, text)
    },
  })
  const empty = useEditorState({
    editor,
    selector: ({ editor: current }) => current?.isEmpty ?? true,
  })

  return (
    <div data-slot="mail-editor" className="flex min-w-0 flex-col gap-2">
      <div className="relative rounded-ctrl border border-input bg-field px-3 py-2 text-sm text-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand">
        {empty && (
          <span aria-hidden="true" className="pointer-events-none absolute text-faint">
            {label}
          </span>
        )}
        <EditorContent editor={editor} />
      </div>
      {toolbar && editor !== null && <FormatBar editor={editor} />}
    </div>
  )
}
