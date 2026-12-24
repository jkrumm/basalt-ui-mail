import { $generateHtmlFromNodes } from '@lexical/html'
import { $toggleLink, LinkNode } from '@lexical/link'
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, ListItemNode, ListNode } from '@lexical/list'
import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin'
import { ListPlugin } from '@lexical/react/LexicalListPlugin'
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin'
import { $createQuoteNode, HeadingNode, QuoteNode } from '@lexical/rich-text'
import { $createParagraphNode, $getSelection, $isRangeSelection, FORMAT_TEXT_COMMAND } from 'lexical'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'

import { type Api, askUrl, type Command, Frame } from './shared'

function Body({ ready }: { ready: (api: Api) => void }) {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    ready({ getHTML: async () => editor.getEditorState().read(() => $generateHtmlFromNodes(editor), { editor }) })
  }, [editor, ready])

  // Lexical has no setBlocksType helper without @lexical/selection; the block under the caret is replaced by hand.
  const quote = () =>
    editor.update(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return
      const block = selection.anchor.getNode().getTopLevelElementOrThrow()
      const next = block.getType() === 'quote' ? $createParagraphNode() : $createQuoteNode()
      block.replace(next, true)
    })

  const run = (command: Command) => {
    if (command === 'bold' || command === 'italic') editor.dispatchCommand(FORMAT_TEXT_COMMAND, command)
    else if (command === 'bullet') editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)
    else if (command === 'ordered') editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)
    else if (command === 'quote') quote()
    else {
      const url = askUrl()
      if (url) editor.update(() => $toggleLink(url))
    }
    editor.focus()
  }

  return (
    <Frame run={run}>
      <RichTextPlugin contentEditable={<ContentEditable />} ErrorBoundary={LexicalErrorBoundary} />
      <HistoryPlugin />
      <ListPlugin />
      <LinkPlugin />
    </Frame>
  )
}

const nodes = [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode]

export const mount = (element: Element, ready: (api: Api) => void) =>
  createRoot(element).render(
    <LexicalComposer
      initialConfig={{
        namespace: 'spike',
        nodes,
        onError: (error) => {
          throw error
        },
      }}
    >
      <Body ready={ready} />
    </LexicalComposer>,
  )
