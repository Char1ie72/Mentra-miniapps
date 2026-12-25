/**
 * Handpan Lens — original numbered tablature library + player logic.
 *
 * Notes are numbered 1–9 as on Charlie's handpan stickers (1–8 around
 * the rim); 9 is the unnumbered centre ding. Every piece below is an
 * original pattern written for this app — no copied tablature.
 * Phrases are space-separated numbers; "|" is a bar line for display
 * in the phone UI and is ignored by the player.
 */

export type Category = "relaxing" | "modern"
export type Difficulty = "Beginner" | "Easy" | "Medium"

export interface Piece {
  id: string
  title: string
  category: Category
  difficulty: Difficulty
  /** Tempo feel, e.g. "Slow and spacious". */
  feel: string
  /** One-line description for the phone library. */
  blurb: string
  /** Phrases of numbered notes; 9 = centre ding. */
  phrases: string[]
}

export const PIECES: Piece[] = [
  // ---- Relaxing -----------------------------------------------------------
  {
    id: "first-light",
    title: "First Light",
    category: "relaxing",
    difficulty: "Beginner",
    feel: "Very slow, let each note ring",
    blurb: "A gentle 8-note loop to learn the layout. Repeat it as long as you like.",
    phrases: ["9 1 3 5 | 3 1 2 9"],
  },
  {
    id: "still-water",
    title: "Still Water",
    category: "relaxing",
    difficulty: "Beginner",
    feel: "Slow and spacious",
    blurb: "Calm pairs of notes with the ding as an anchor.",
    phrases: ["9 3 | 5 3 | 9 2 | 4 2", "9 3 | 5 7 | 5 3 | 1 9"],
  },
  {
    id: "evening-garden",
    title: "Evening Garden",
    category: "relaxing",
    difficulty: "Easy",
    feel: "Slow, breathing pace",
    blurb: "A wandering melody that keeps coming home to the ding.",
    phrases: [
      "9 1 3 5 7 5 3 1",
      "9 2 4 6 5 4 2 1",
      "9 1 3 5 8 7 5 3",
      "2 1 9 1 3 1 9 9",
    ],
  },
  {
    id: "moonrise",
    title: "Moonrise",
    category: "relaxing",
    difficulty: "Easy",
    feel: "Slow, rising and falling",
    blurb: "Long climbs up the scale and soft landings.",
    phrases: [
      "9 1 2 3 4 5 6 7",
      "8 7 6 5 4 3 2 1",
      "9 3 5 7 8 7 5 3",
      "1 2 3 1 9 1 9 9",
    ],
  },
  {
    id: "slow-tide",
    title: "Slow Tide",
    category: "relaxing",
    difficulty: "Medium",
    feel: "Slow with a gentle sway",
    blurb: "Odd and even notes answering each other like waves.",
    phrases: [
      "9 1 5 3 7 5 3 1",
      "9 2 6 4 8 6 4 2",
      "9 1 5 3 7 8 7 5",
      "3 5 4 2 1 2 9 9",
    ],
  },
  {
    id: "night-garden",
    title: "Night Garden",
    category: "relaxing",
    difficulty: "Medium",
    feel: "Unhurried, lots of space",
    blurb: "Sparse high notes over a steady ding heartbeat.",
    phrases: [
      "9 7 9 5 9 8 9 7",
      "9 6 9 4 9 7 9 5",
      "9 8 7 5 3 5 7 8",
      "7 5 3 1 2 1 9 9",
    ],
  },
  {
    id: "long-breath",
    title: "Long Breath",
    category: "relaxing",
    difficulty: "Medium",
    feel: "Very slow, meditative",
    blurb: "A longer journey out and back. Lovely with Loop on.",
    phrases: [
      "9 1 3 2 4 3 5 4",
      "6 5 7 6 8 7 5 3",
      "9 2 4 3 5 4 6 5",
      "7 5 3 2 1 2 9 9",
      "9 3 5 7 8 7 6 5",
      "4 3 2 1 2 3 1 9",
    ],
  },
  // ---- Modern -------------------------------------------------------------
  {
    id: "first-groove",
    title: "First Groove",
    category: "modern",
    difficulty: "Beginner",
    feel: "Steady pulse, even notes",
    blurb: "An 8-note rhythmic loop — the ding keeps the beat.",
    phrases: ["9 1 9 3 | 9 1 9 5"],
  },
  {
    id: "city-rain",
    title: "City Rain",
    category: "modern",
    difficulty: "Beginner",
    feel: "Light and bouncy",
    blurb: "Quick alternating hands, easy to loop.",
    phrases: ["1 5 2 5 | 3 5 2 5", "1 5 2 5 | 4 3 2 9"],
  },
  {
    id: "neon-river",
    title: "Neon River",
    category: "modern",
    difficulty: "Easy",
    feel: "Flowing, medium pace",
    blurb: "Rolling patterns that move around the pan.",
    phrases: [
      "9 1 3 1 5 3 1 3",
      "9 2 4 2 6 4 2 4",
      "9 3 5 3 7 5 3 5",
      "8 7 5 3 2 1 9 9",
    ],
  },
  {
    id: "pulse-wave",
    title: "Pulse Wave",
    category: "modern",
    difficulty: "Easy",
    feel: "Driving, ding on the beat",
    blurb: "A modern groove built on a steady centre pulse.",
    phrases: [
      "9 3 9 5 9 3 9 7",
      "9 3 9 5 9 8 7 5",
      "9 4 9 6 9 4 9 5",
      "9 3 5 7 8 7 5 9",
    ],
  },
  {
    id: "glass-steps",
    title: "Glass Steps",
    category: "modern",
    difficulty: "Medium",
    feel: "Syncopated, playful",
    blurb: "Staircase runs with little hops back down.",
    phrases: [
      "1 2 3 5 4 5 6 8",
      "7 8 6 7 5 6 4 5",
      "3 4 2 3 1 2 9 1",
      "3 5 7 8 7 5 3 9",
    ],
  },
  {
    id: "orbit",
    title: "Orbit",
    category: "modern",
    difficulty: "Medium",
    feel: "Circular, hypnotic",
    blurb: "Patterns that circle the ding and keep shifting.",
    phrases: [
      "9 1 5 2 6 3 7 4",
      "8 4 7 3 6 2 5 1",
      "9 5 1 6 2 7 3 8",
      "4 8 3 7 2 6 1 9",
    ],
  },
  {
    id: "skyline",
    title: "Skyline",
    category: "modern",
    difficulty: "Medium",
    feel: "Upbeat, melodic",
    blurb: "A longer modern melody with a bright top line.",
    phrases: [
      "5 7 8 7 5 3 5 7",
      "6 8 7 6 4 6 5 4",
      "5 7 8 7 5 3 2 3",
      "1 3 5 3 2 1 9 9",
      "7 8 7 5 6 7 5 3",
      "4 5 3 2 1 2 9 9",
    ],
  },
]

/** Parse one phrase string into note numbers (1–9), ignoring bar lines. */
export function parsePhrase(phrase: string): number[] {
  const notes: number[] = []
  for (const token of phrase.split(/\s+/)) {
    if (!token || token === "|") continue
    const n = Number(token)
    if (Number.isInteger(n) && n >= 1 && n <= 9) notes.push(n)
  }
  return notes
}

/** All notes of a piece in playing order. */
export function pieceNotes(piece: Piece): number[] {
  const notes: number[] = []
  for (const phrase of piece.phrases) notes.push(...parsePhrase(phrase))
  return notes
}

export function findPiece(id: string): Piece {
  return PIECES.find((p) => p.id === id) ?? PIECES[0]
}

/** Index of the next/previous piece in library order, wrapping round. */
export function stepPieceIndex(currentId: string, delta: 1 | -1): number {
  const i = PIECES.findIndex((p) => p.id === currentId)
  const base = i < 0 ? 0 : i
  return (base + delta + PIECES.length) % PIECES.length
}

// ---- player state machine ---------------------------------------------------

export interface PlayerState {
  /** Index of the next note to play; == notes.length when finished. */
  position: number
  /** How many wrong notes were heard in this run. */
  mistakes: number
  /** How many full loops completed. */
  loops: number
  finished: boolean
}

export function newPlayer(): PlayerState {
  return {position: 0, mistakes: 0, loops: 0, finished: false}
}

export type HeardResult = "advanced" | "wrong" | "finished" | "looped"

/**
 * Feed one heard note number into the player. Only the expected note
 * advances; a wrong note is counted and the position holds. At the end
 * the piece either finishes or loops back to the start.
 */
export function hearNote(
  player: PlayerState,
  notes: number[],
  heard: number,
  loop: boolean,
): HeardResult {
  if (player.finished || notes.length === 0) return "finished"
  const expected = notes[player.position]
  if (heard !== expected) {
    player.mistakes += 1
    return "wrong"
  }
  player.position += 1
  if (player.position >= notes.length) {
    if (loop) {
      player.position = 0
      player.loops += 1
      return "looped"
    }
    player.finished = true
    return "finished"
  }
  return "advanced"
}

/** Manual advance (phone Next button / watch tap in manual mode). */
export function manualAdvance(
  player: PlayerState,
  notes: number[],
  loop: boolean,
): HeardResult {
  if (player.finished || notes.length === 0) return "finished"
  return hearNote(player, notes, notes[player.position], loop)
}

/** Step back one note (phone Back button). */
export function stepBack(player: PlayerState): void {
  if (player.finished) {
    player.finished = false
    player.position = Math.max(0, player.position - 1)
    return
  }
  player.position = Math.max(0, player.position - 1)
}

// ---- lens rendering -----------------------------------------------------------

function noteLabel(note: number, centreLabel: string): string {
  return note === 9 ? `9 (${centreLabel})` : String(note)
}

export interface LensView {
  title: string
  notes: number[]
  position: number
  finished: boolean
  statusLine: string
  centreLabel: string
}

/**
 * The 5-line lens page, transcript-style: title + progress, the notes
 * just played, the big current note, what's coming, and a status line.
 */
export function lensLines(view: LensView): string[] {
  const total = view.notes.length
  const shown = Math.min(view.position + 1, total)
  const lines: string[] = [`${view.title}  ${shown}/${total}`]

  const before = view.notes.slice(Math.max(0, view.position - 6), view.position)
  lines.push(before.length ? `… ${before.join(" ")}` : "— start —")

  if (view.finished) {
    lines.push("♪ Finished ♪")
    lines.push("Well played")
  } else {
    const current = view.notes[view.position]
    const next = view.notes.slice(view.position + 1, view.position + 4)
    lines.push(
      `▶ ${noteLabel(current, view.centreLabel)} ◀` +
        (next.length ? `   next ${next.join(" ")}` : "   last note"),
    )
    const upcoming = view.notes.slice(view.position + 1, view.position + 13)
    lines.push(upcoming.length ? upcoming.join(" ") : "· · ·")
  }
  lines.push(view.statusLine)
  return lines.slice(0, 5)
}
