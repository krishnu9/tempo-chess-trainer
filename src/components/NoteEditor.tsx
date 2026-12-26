import { useEffect, useRef, useState } from 'react'
import { StickyNote } from 'lucide-react'

const SAVE_DELAY = 500

/** Saves shortly after typing stops, on blur, and on unmount. Key it by move. */
export function NoteEditor({
  san,
  note,
  isMine,
  onSave,
}: {
  san: string
  note: string
  isMine: boolean
  onSave: (note: string) => void
}) {
  const [text, setText] = useState(note)
  const save = useRef(onSave)
  const pending = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    save.current = onSave
  })

  const flush = () => {
    clearTimeout(timer.current)
    if (pending.current === null) return
    save.current(pending.current)
    pending.current = null
  }

  // A board drag can change the move without blurring the field first.
  useEffect(() => flush, [])

  return (
    <div className="rounded-lg border border-line bg-panel px-3 py-2">
      <label htmlFor="move-note" className="flex items-center gap-1.5 text-[11px] font-medium">
        <StickyNote size={12} className="text-muted-foreground" />
        Note on <span className="font-mono">{san}</span>
      </label>
      <textarea
        id="move-note"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          pending.current = e.target.value
          clearTimeout(timer.current)
          timer.current = setTimeout(flush, SAVE_DELAY)
        }}
        onBlur={flush}
        rows={2}
        placeholder={isMine ? 'Why do you play this move?' : 'What is this move aiming for?'}
        aria-describedby="move-note-help"
        className="mt-1.5 w-full resize-y rounded-md border border-line bg-panel2/40 px-2.5 py-1.5 text-[12px] leading-5 text-ink outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-brand/60"
      />
      <p id="move-note-help" className="text-[10px] text-muted-foreground">
        {isMine ? 'Shown in training when you miss this move.' : 'Kept here. Training shows notes on your own moves.'}
      </p>
    </div>
  )
}
