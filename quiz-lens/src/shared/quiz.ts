/**
 * Quiz Lens — pure question-detection / prompt / parsing / lens logic.
 *
 * Kept free of SDK and DOM imports so it can be unit-tested with
 * synthetic transcripts (face-to-face questions, TV quiz speech with
 * multiple-choice options read aloud, ordinary chatter).
 *
 * Speed is the feature: detection favours firing early on a likely
 * complete question (interim "?" or a full set of options) over
 * waiting for certainty. The background layer dedupes by question key
 * and lets a newer question supersede a pending request.
 */

export interface QuestionCandidate {
  /** The question text to send (question + any options heard). */
  text: string
  /** Dedupe key: normalised question core + options signature. */
  key: string
  /** True when multiple-choice options were heard. */
  hasOptions: boolean
  /** How many option letters were detected (0-4). */
  optionCount: number
  /**
   * True when this looks complete enough to answer from an interim
   * transcript without waiting for a pause: an explicit "?", or a
   * full A-D option set following a question.
   */
  speculativeComplete: boolean
}

const QUESTION_STARTERS = [
  "who", "what", "where", "when", "why", "how", "which", "whose", "whom",
  "can", "could", "do", "does", "did", "is", "are", "was", "were",
  "will", "would", "shall", "should", "has", "have", "had",
  // Quiz imperatives: "Name the...", "Give me...", "Spell..."
  "name", "give", "tell", "list", "spell", "identify",
]

/** Filler a quiz host puts before the actual question. */
const HOST_PREFIX =
  /^(?:okay|ok|right|so|now|next(?: question)?|question(?: number)? \w+|your question(?: is)?|here(?:'s| is)(?: your)? question|for (?:£|\$)?[\d,]+(?: pounds| dollars)?|on to (?:the )?next|and)[\s,:-]+/i

export function normaliseSpeech(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** Strip quiz-host lead-ins ("Next question:", "For £500,") repeatedly. */
export function stripHostPrefix(text: string): string {
  let out = normaliseSpeech(text)
  for (let i = 0; i < 4; i++) {
    const next = out.replace(HOST_PREFIX, "")
    if (next === out) break
    out = next.trim()
  }
  return out
}

function firstWord(text: string): string {
  const m = text.toLowerCase().match(/[a-z']+/)
  return m ? m[0] : ""
}

/** Detect option letters read aloud: "A) Paris B) Rome", "option C", "is it A...". */
export function detectOptions(text: string): string[] {
  const found = new Set<string>()
  const patterns = [
    /\b([abcd])\s*[).:]\s+\S/gi,
    /\boption\s+([abcd])\b/gi,
    /\banswer\s+([abcd])\b/gi,
  ]
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) found.add(m[1].toLowerCase())
  }
  // Spoken list without punctuation: "is it paris rome madrid or berlin"
  // is too ambiguous to count; only lettered options count here.
  return [...found].sort()
}

export function isQuestionLike(text: string): boolean {
  const clean = stripHostPrefix(text)
  if (!clean) return false
  if (clean.includes("?")) return true
  const starter = firstWord(clean)
  if (QUESTION_STARTERS.includes(starter) && countWords(clean) >= 3) return true
  // "In which year...", "On what date...", "At what temperature..."
  if (/^(in|on|at|by|from|to|for|with|under|over)\s+(what|which|whose|how)\b/i.test(clean)) {
    return countWords(clean) >= 4
  }
  return false
}

/**
 * Find the latest question in a stretch of heard speech. Speech is
 * joined recent-last; the candidate starts at the last sentence that
 * looks like a question (or a host lead-in to one) and includes any
 * options read after it. Returns null for ordinary chatter.
 */
export function extractQuestion(speech: string): QuestionCandidate | null {
  const joined = normaliseSpeech(speech)
  if (!joined) return null
  // Split into sentence-ish segments, keeping "?" with its segment.
  const segments = joined
    .split(/(?<=[?.!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (segments.length === 0) return null

  // Walk backwards for the newest question-like segment. A segment
  // that is only options ("A) Paris. B) Rome.") attaches to the
  // question before it, so keep scanning past pure-option segments.
  let start = -1
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]
    if (isQuestionLike(seg)) {
      start = i
      break
    }
    // A host lead-in segment ("Your next question is this") points at
    // the following segment even if that segment's wording is odd.
    if (/^(your |the |next |here)/i.test(seg) && /\bquestion\b/i.test(seg) && i + 1 < segments.length) {
      start = i + 1
      break
    }
  }
  if (start < 0) return null

  const text = stripHostPrefix(segments.slice(start).join(" "))
  if (countWords(text) < 3) return null
  const options = detectOptions(text)
  const hasOptions = options.length >= 2
  const speculativeComplete =
    text.includes("?") || (hasOptions && options.length >= 4)
  return {
    text,
    key: questionKey(text),
    hasOptions,
    optionCount: options.length,
    speculativeComplete,
  }
}

/**
 * Dedupe key. Same question re-heard (final after interim, host
 * repeats it) maps to the same key; the same question with options
 * added later maps to a different key, so an updated answer with the
 * options can supersede an early speculative one.
 */
export function questionKey(text: string): string {
  const options = detectOptions(text)
  const core = stripHostPrefix(text)
    .toLowerCase()
    .replace(/\b[abcd]\s*[).:]\s*/g, " ")
    .replace(/[^a-z0-9£$ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 24)
    .join(" ")
  return options.length >= 2 ? `${core}|opts:${options.join("")}` : core
}

/** Minimal prompt: tiny in, tiny out — every token costs latency. */
export function buildPrompt(questionText: string): string {
  return [
    "Answer this quiz question heard via speech recognition (errors possible).",
    "Reply ONLY in this format, nothing else:",
    "A: <the answer, max 12 words; if lettered options are given, \"B — option text\">",
    "C: sure|likely|guess",
    "Always give your best guess, never refuse or explain. UK English.",
    "The question or options may be partial; use what is there.",
    `Heard: ${questionText}`,
  ].join("\n")
}

export interface ParsedAnswer {
  answer: string
  confidence: "sure" | "likely" | "guess"
}

export function parseAnswer(raw: string): ParsedAnswer {
  const lines = raw
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim())
    .filter(Boolean)
  let answer = ""
  let confidence: ParsedAnswer["confidence"] = "likely"
  for (const line of lines) {
    const a = line.match(/^A(?:NSWER)?\s*:\s*(.+)$/i)
    if (a && !answer) answer = a[1].trim()
    const c = line.match(/^C(?:ONFIDENCE)?\s*:\s*(sure|likely|guess)/i)
    if (c) confidence = c[1].toLowerCase() as ParsedAnswer["confidence"]
  }
  if (!answer) {
    // Model ignored the format: first line is the best-effort answer.
    answer = (lines[0] ?? "").replace(/^A(?:NSWER)?\s*:\s*/i, "").trim()
  }
  answer = answer.replace(/^["“]|["”]$/g, "").trim()
  if (!answer) answer = "No answer — try Answer now"
  const words = answer.split(/\s+/).filter(Boolean)
  if (words.length > 18) answer = words.slice(0, 18).join(" ") + "…"
  return {answer, confidence}
}

/** Wrap text to a fixed character width for the lens. */
export function wrapText(text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split("\n")) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      out.push("")
      continue
    }
    let line = ""
    for (const word of words) {
      if (line.length === 0) line = word
      else if (line.length + 1 + word.length <= width) line += " " + word
      else {
        out.push(line)
        line = word
      }
      while (line.length > width) {
        out.push(line.slice(0, width))
        line = line.slice(width)
      }
    }
    if (line) out.push(line)
  }
  return out
}

export const LENS_LINES = 5

/**
 * Lens pages for an answer: the answer itself first and prominent,
 * then a short question echo so he knows which question it belongs
 * to, then a "~ likely"/"~ guess" marker only when unsure. Almost
 * always one page; bezel pages only if a long answer spills.
 */
export function answerLensPages(
  parsed: ParsedAnswer,
  questionText: string,
  width: number,
): string[] {
  const answerLines = wrapText(`▶ ${parsed.answer}`, width)
  const echo = wrapText(`Q: ${questionText}`, width).slice(0, 2)
  const marker =
    parsed.confidence === "sure" ? [] : [`~ ${parsed.confidence}`]
  const all = [...answerLines, ...echo, ...marker]
  const pages: string[] = []
  for (let i = 0; i < all.length; i += LENS_LINES) {
    pages.push(all.slice(i, i + LENS_LINES).join("\n"))
  }
  return pages.length > 0 ? pages : [parsed.answer]
}

/** "Thinking" lens text: instant feedback + which question. */
export function thinkingLensText(questionText: string, width: number): string {
  const echo = wrapText(`Q: ${questionText}`, width).slice(0, 3)
  return ["● Thinking…", ...echo].slice(0, LENS_LINES).join("\n")
}

/**
 * Retention pruning for memory-only items. retentionMin 0 means
 * "don't keep": items already covered/answered go straight away and
 * nothing is held longer than 2 minutes. Returns the kept items.
 */
export function pruneByRetention<T extends {at: number}>(
  items: T[],
  retentionMin: number,
  now: number,
  coveredBefore = 0,
): T[] {
  if (retentionMin === 0) {
    return items.filter((item) => item.at >= now - 2 * 60_000 && item.at > coveredBefore)
  }
  const cutoff = now - retentionMin * 60_000
  return items.filter((item) => item.at > cutoff)
}
