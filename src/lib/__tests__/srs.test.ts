import { describe, expect, it } from 'vitest'
import { DAY, cardKey, gradeCard, isDue, newCard, pruneCards, reviewCard } from '../srs'
import { epd } from '../chess'
import { addLine, emptyRoot, myPositions, removeAt } from '../tree'

describe('spaced repetition', () => {
  const now = 1_700_000_000_000

  it('promotes correct answers', () => {
    let card = newCard('rep', 'fen', now)
    expect(isDue(card, now)).toBe(true)
    card = gradeCard(card, true, now)
    expect(card.interval).toBe(1)
    expect(card.due).toBe(now + DAY)
    card = gradeCard(card, true, now)
    expect(card.interval).toBe(3)
    expect(card.reps).toBe(2)
  })

  it('lapses reset the interval and lower ease', () => {
    let card = newCard('rep', 'fen', now)
    card = { ...card, interval: 20, ease: 2.5, reps: 4 }
    card = gradeCard(card, false, now)
    expect(card.interval).toBe(0)
    expect(card.lapses).toBe(1)
    expect(card.ease).toBe(2.3)
    expect(card.due).toBe(now + 10 * 60_000)
  })

  it('leaves the schedule alone for early correct answers', () => {
    const card = { ...newCard('rep', 'fen', now), interval: 10, due: now + 9 * DAY, reps: 3 }
    expect(reviewCard(card, true, now)).toEqual(card)
    expect(reviewCard(card, true, card.due).interval).toBe(25)
    expect(reviewCard(card, false, now).interval).toBe(0)
  })

  it('drops cards for deleted moves only', () => {
    const { root } = addLine(addLine(emptyRoot(), ['e4', 'e5', 'Nf3']).root, ['d4', 'd5', 'c4'])
    const rep = { id: 'r', name: 'R', side: 'white' as const, root, createdAt: now, updatedAt: now }
    const cards = Object.fromEntries(
      myPositions(root, 'white').map(({ node }) => [cardKey('r', epd(node.fen)), newCard('r', epd(node.fen), now)]),
    )
    expect(Object.keys(cards)).toHaveLength(3)
    expect(pruneCards(cards, [rep])).toEqual(cards)
    expect(Object.keys(pruneCards(cards, [{ ...rep, root: removeAt(root, ['e2e4']) }]))).toHaveLength(2)
  })
})
