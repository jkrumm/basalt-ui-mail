import type { MouseEvent, ReactNode } from 'react'

export type Command = 'bold' | 'italic' | 'link' | 'bullet' | 'ordered' | 'quote'
export type Api = { getHTML: () => Promise<string> }

const LABELS: Record<Command, string> = {
  bold: 'Bold',
  italic: 'Italic',
  link: 'Link',
  bullet: 'List',
  ordered: 'Numbers',
  quote: 'Quote',
}

/** The composer's frame, the same for every candidate. The quoted original sits outside the editor. */
export function Frame({ run, children }: { run: (command: Command) => void; children: ReactNode }) {
  const keep = (event: MouseEvent) => event.preventDefault()
  return (
    <div style={{ padding: 8, font: '16px system-ui' }}>
      <div role="toolbar" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {(Object.keys(LABELS) as Command[]).map((command) => (
          <button key={command} type="button" data-cmd={command} onMouseDown={keep} onClick={() => run(command)}>
            {LABELS[command]}
          </button>
        ))}
      </div>
      <div style={{ border: '1px solid', padding: 8, marginBlock: 8 }}>{children}</div>
      <blockquote data-quoted style={{ borderLeft: '2px solid', margin: 0, paddingLeft: 8 }}>
        <p>On Tuesday, Alex Example wrote:</p>
        <p>Can you send the plan?</p>
      </blockquote>
    </div>
  )
}

export const askUrl = () => window.prompt('Link URL')
