/**
 * Handpan Lens — original numbered tablature library + player logic.
 *
 * Notes are numbered 1–9 as on Charlie's handpan stickers (1–8 around
 * the rim); 9 is the unnumbered centre ding. Every piece below is an
 * original pattern written for this app — no copied tablature.
 * Phrases are space-separated numbers; "|" is a bar line in the
 * source data and is regrouped for display. v1.1.0 shows the whole
 * piece on the lens at once — no listening, no calibration.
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

// ---- lens paging: whole piece in one go ------------------------------------

/** Phrase lines shown per lens page (lines 2-4 of the 5-line display). */
export const PHRASES_PER_PAGE = 3

/**
 * One phrase as a spaced lens line, grouped in fours:
 * "9  1  3  5 | 3  1  2  9". Wide spacing makes the fixed-font
 * numbers read large on the G1.
 */
export function formatPhraseLine(phrase: string): string {
  const notes = parsePhrase(phrase)
  const groups: string[] = []
  for (let i = 0; i < notes.length; i += 4) {
    groups.push(notes.slice(i, i + 4).join("  "))
  }
  return groups.join(" | ")
}

/** All formatted phrase lines of a piece, in order. */
export function pieceLines(piece: Piece): string[] {
  return piece.phrases.map(formatPhraseLine)
}

/** Phrase lines chunked into lens pages. Short pieces = one page. */
export function piecePages(piece: Piece): string[][] {
  const lines = pieceLines(piece)
  const pages: string[][] = []
  for (let i = 0; i < lines.length; i += PHRASES_PER_PAGE) {
    pages.push(lines.slice(i, i + PHRASES_PER_PAGE))
  }
  return pages.length ? pages : [[]]
}

export function pageCount(piece: Piece): number {
  return piecePages(piece).length
}

/** Clamp a page index into range for a piece. */
export function clampPage(piece: Piece, page: number): number {
  return Math.min(Math.max(0, page), pageCount(piece) - 1)
}

const CATEGORY_LABEL: Record<Category, string> = {
  relaxing: "Relaxing",
  modern: "Modern",
}

/**
 * The 5-line lens page: title line, up to three phrase lines with the
 * whole sequence visible, and a footer with page + piece position.
 * Blank lines pad short pieces so the footer stays on line 5.
 */
export function lensLines(piece: Piece, page: number): string[] {
  const pages = piecePages(piece)
  const current = clampPage(piece, page)
  const pieceNumber = PIECES.findIndex((p) => p.id === piece.id) + 1
  const lines: string[] = [
    `${piece.title} · ${CATEGORY_LABEL[piece.category]} · ${piece.difficulty}`,
  ]
  for (let i = 0; i < PHRASES_PER_PAGE; i++) {
    lines.push(pages[current][i] ?? "")
  }
  lines.push(
    `Page ${current + 1}/${pages.length} · Piece ${pieceNumber}/${PIECES.length} · 9 = centre ding`,
  )
  return lines.slice(0, 5)
}
