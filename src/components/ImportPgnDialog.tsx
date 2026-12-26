'use client'

import { ArrowLeft, Download, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Modal } from '@/components/kit'
import { mergeGames, readPgn, type PgnFile } from '@/lib/pgn-import'
import { fetchStudy, parseStudyLink } from '@/lib/study'
import type { Repertoire } from '@/lib/types'
import { useStore } from '@/store/store'

const count = (n: number, noun: string) => `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

const MAX_LISTED = 5

function Issues({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] leading-5">
      <p className="font-medium text-ink">{title}</p>
      <ul className="list-disc pl-4 text-muted-foreground">
        {items.slice(0, MAX_LISTED).map((item, i) => (
          <li key={i} className="break-words">
            {item}
          </li>
        ))}
        {items.length > MAX_LISTED && <li>and {items.length - MAX_LISTED} more</li>}
      </ul>
    </div>
  )
}

function Option({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-brand"
      />
      {label}
    </label>
  )
}

/** Reads a PGN or a Lichess study, shows what it would change, then adds it to the repertoire. */
export function ImportPgnDialog({
  rep,
  open,
  onClose,
  onImported,
}: {
  rep: Repertoire
  open: boolean
  onClose: () => void
  onImported: (note: string) => void
}) {
  const importGames = useStore((s) => s.importGames)
  const [link, setLink] = useState('')
  const [chapterOnly, setChapterOnly] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [file, setFile] = useState<PgnFile | null>(null)
  const [variations, setVariations] = useState(true)
  const [notes, setNotes] = useState(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const study = parseStudyLink(link)
  const preview = useMemo(
    () => (file ? mergeGames(rep.root, rep.side, file.games, { variations, notes }) : null),
    [file, rep, variations, notes],
  )
  const otherSide = file?.games.filter((g) => g.orientation && g.orientation !== rep.side).length ?? 0

  const close = () => {
    request.current?.abort()
    setBusy(false)
    setFile(null)
    setError(null)
    onClose()
  }

  const read = (pgn: string) => {
    const result = readPgn(pgn)
    if (result.games.length) {
      setFile(result)
      setError(null)
    } else if (result.skipped.length) {
      const [first] = result.skipped
      setError(
        result.skipped.length === 1
          ? `Nothing to import: “${first.name}” ${first.reason}.`
          : `Nothing to import. All ${result.skipped.length} games were skipped. “${first.name}” ${first.reason}.`,
      )
    } else setError('No games found. Paste PGN text or choose a PGN file.')
  }

  const readText = () => {
    setBusy(true)
    // A large file takes a few seconds, so let the button change first.
    setTimeout(() => {
      read(text)
      setBusy(false)
    }, 30)
  }

  const readStudy = async () => {
    if (!study) {
      setError('This is not a Lichess study link. It should look like lichess.org/study/abcd1234.')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(null)
    try {
      const pgn = await fetchStudy(chapterOnly ? study : { studyId: study.studyId }, controller.signal)
      if (!controller.signal.aborted) read(pgn)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'The study could not be read.')
    } finally {
      if (request.current === controller) setBusy(false)
    }
  }

  const confirm = () => {
    if (!file) return
    const result = importGames(rep.id, file.games, { variations, notes })
    if (!result) {
      setError('There is not enough browser storage for this import. Nothing was added. Try fewer games.')
      return
    }
    setText('')
    setLink('')
    setChapterOnly(false)
    close()
    onImported(
      [`+${count(result.added, 'move')}`, result.notes ? count(result.notes, 'note') : ''].filter(Boolean).join(', '),
    )
  }

  if (file && preview) {
    const nothing = !preview.added && !preview.notes
    return (
      <Modal
        open={open}
        onClose={close}
        title="Check the import"
        width="max-w-lg"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setFile(null)
                setError(null)
              }}
            >
              <ArrowLeft size={14} />
              Back
            </Button>
            <Button variant="primary" onClick={confirm} disabled={nothing}>
              <Upload size={14} />
              {preview.added || nothing ? `Add ${count(preview.added, 'move')}` : `Add ${count(preview.notes, 'note')}`}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm leading-6" aria-live="polite">
            {nothing ? (
              <>Everything here is already in {rep.name}.</>
            ) : (
              <>
                {count(file.games.length, 'game')} will add{' '}
                <span className="font-semibold">{count(preview.added, 'new move')}</span>
                {preview.notes > 0 && <> and {count(preview.notes, 'note')}</>} to {rep.name}.
              </>
            )}
          </p>
          <div className="space-y-2">
            <Option checked={variations} onChange={setVariations} label="Include side variations" />
            <Option checked={notes} onChange={setNotes} label="Save comments as notes on moves" />
          </div>
          {otherSide > 0 && (
            <Issues
              title="Check the colour"
              items={[
                `${otherSide} of ${count(file.games.length, 'game')} ${otherSide === 1 ? 'is' : 'are'} set up for ${
                  rep.side === 'white' ? 'Black' : 'White'
                }, but this is a ${rep.side === 'white' ? 'White' : 'Black'} repertoire.`,
              ]}
            />
          )}
          <Issues title="Skipped" items={file.skipped.map((s) => `“${s.name}” ${s.reason}.`)} />
          <Issues
            title="Lines cut short"
            items={file.cut.map((c) => `“${c.name}” stops before ${c.move}, which could not be played.`)}
          />
          {preview.mistakes > 0 && (
            <p className="text-[11px] leading-5 text-muted-foreground">
              Leaves out {count(preview.mistakes, 'line')} where your own move is marked ? or ??.
            </p>
          )}
          {preview.notesKept > 0 && (
            <p className="text-[11px] leading-5 text-muted-foreground">
              Leaves out {count(preview.notesKept, 'comment')} on moves that already have a note.
            </p>
          )}
          {error && (
            <p role="alert" className="text-[11px] text-danger">
              {error}
            </p>
          )}
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Import lines"
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" onClick={readText} disabled={busy || !text.trim()}>
            {busy ? 'Reading…' : 'Review import'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && link.trim()) void readStudy()
          }}
        >
          <label htmlFor="study-link" className="text-xs font-medium">
            Lichess study link
          </label>
          <div className="flex gap-2">
            <Input
              id="study-link"
              value={link}
              onChange={(e) => {
                setLink(e.target.value)
                setError(null)
              }}
              placeholder="https://lichess.org/study/…"
            />
            <Button type="submit" variant="outline" disabled={busy || !link.trim()}>
              <Download size={14} />
              {busy ? 'Loading…' : 'Load study'}
            </Button>
          </div>
          {study?.chapterId && (
            <Option checked={chapterOnly} onChange={setChapterOnly} label="Only the chapter in this link" />
          )}
        </form>
        <div className="space-y-2">
          <label htmlFor="pgn-text" className="text-xs font-medium">
            Or paste PGN
          </label>
          <textarea
            id="pgn-text"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setError(null)
            }}
            rows={7}
            placeholder={'1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6'}
            className="w-full resize-y rounded-lg border border-line bg-panel px-3 py-2 font-mono text-[12px] text-ink outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-brand/60"
          />
          <Button variant="subtle" size="sm" onClick={() => fileInput.current?.click()}>
            Choose PGN file
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            className="hidden"
            onChange={async (e) => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              if (!picked) return
              setText(await picked.text())
              setError(null)
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-[11px] text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
