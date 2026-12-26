export type StudyLink = { studyId: string; chapterId?: string }

/** Finds the study, and the chapter when present, in a Lichess study address. */
export function parseStudyLink(text: string): StudyLink | null {
  const match = text
    .trim()
    .match(/^(?:https?:\/\/)?(?:www\.)?lichess\.org\/(?:api\/)?study\/(?:embed\/)?(\w{8})(?:\/(\w{8}))?(?:\.pgn)?\/?(?:[?#].*)?$/i)
  if (!match) return null
  return match[2] ? { studyId: match[1], chapterId: match[2] } : { studyId: match[1] }
}

export function studyUrl({ studyId, chapterId }: StudyLink): string {
  const path = chapterId ? `${studyId}/${chapterId}` : studyId
  return `https://lichess.org/api/study/${path}.pgn?clocks=false&comments=true&variations=true&orientation=true`
}

/** Downloads a study straight from the browser. Lichess allows this for any site. */
export async function fetchStudy(link: StudyLink, signal?: AbortSignal): Promise<string> {
  let response: Response
  try {
    response = await fetch(studyUrl(link), { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Lichess could not be reached. Check your connection and try again.')
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('This study is private. Make it unlisted or public on Lichess, or export its PGN and paste it here.')
  }
  if (response.status === 404) throw new Error('Lichess has no study at this link.')
  if (response.status === 429) throw new Error('Lichess is limiting downloads. Wait a minute and try again.')
  if (!response.ok) throw new Error(`Lichess answered with an error (${response.status}). Try again later.`)
  return response.text()
}
