import {describe, expect, test} from "bun:test"
import {
  answerLensPages,
  buildPrompt,
  detectOptions,
  extractQuestion,
  isQuestionLike,
  parseAnswer,
  pruneByRetention,
  questionKey,
  thinkingLensText,
} from "../src/shared/quiz"

describe("question detection — face to face", () => {
  test("plain question with ?", () => {
    const c = extractQuestion("What is the capital of France?")
    expect(c?.text).toBe("What is the capital of France?")
    expect(c?.speculativeComplete).toBe(true)
  })
  test("question without punctuation (transcription often drops it)", () => {
    const c = extractQuestion("who wrote the play hamlet")
    expect(c).not.toBeNull()
    expect(c?.speculativeComplete).toBe(false) // waits for the pause
  })
  test("quiz imperative", () => {
    expect(extractQuestion("Name the largest planet in our solar system")).not.toBeNull()
  })
  test("in which year", () => {
    expect(isQuestionLike("In which year did the Berlin Wall fall")).toBe(true)
  })
  test("host lead-in stripped", () => {
    const c = extractQuestion("Okay, next question. For £500, what is the capital of Japan?")
    expect(c?.text.toLowerCase()).toContain("capital of japan")
    expect(c?.text.toLowerCase()).not.toContain("next question")
  })
  test("latest question wins over earlier chatter", () => {
    const c = extractQuestion(
      "That last one was easy. Everyone laughed. Which ocean is the largest?",
    )
    expect(c?.text).toContain("Which ocean")
  })
})

describe("question detection — TV with options", () => {
  const tv =
    "Which of these is a noble gas? Is it A) Oxygen B) Helium C) Nitrogen D) Carbon dioxide"
  test("options detected", () => {
    expect(detectOptions(tv)).toEqual(["a", "b", "c", "d"])
    const c = extractQuestion(tv)
    expect(c?.hasOptions).toBe(true)
    expect(c?.optionCount).toBe(4)
    expect(c?.speculativeComplete).toBe(true)
  })
  test("options in following sentences attach to the question", () => {
    const c = extractQuestion(
      "What is the chemical symbol for gold. A) Au. B) Ag. C) Gd. D) Go.",
    )
    expect(c?.hasOptions).toBe(true)
    expect(c?.text).toContain("chemical symbol")
  })
  test("partial options still a question, not speculative-complete without ?", () => {
    const c = extractQuestion("Which city hosted the first modern Olympics A) Athens B) Rome")
    expect(c?.hasOptions).toBe(true)
    expect(c?.optionCount).toBe(2)
    expect(c?.speculativeComplete).toBe(false)
  })
})

describe("non-question chatter ignored", () => {
  test("statements", () => {
    expect(extractQuestion("That was a great answer, well done everyone.")).toBeNull()
    expect(extractQuestion("The scores are very close tonight.")).toBeNull()
    expect(extractQuestion("")).toBeNull()
  })
})

describe("dedupe keys", () => {
  test("same question interim then final = same key", () => {
    expect(questionKey("What is the capital of France?")).toBe(
      questionKey("what is the capital of france"),
    )
  })
  test("same question with options added = new key (supersede allowed)", () => {
    const plain = questionKey("Which is a noble gas?")
    const withOpts = questionKey("Which is a noble gas? A) Oxygen B) Helium C) Nitrogen D) Carbon")
    expect(withOpts).not.toBe(plain)
  })
  test("different questions differ", () => {
    expect(questionKey("What is the capital of France?")).not.toBe(
      questionKey("What is the capital of Spain?"),
    )
  })
})

describe("prompt and parsing", () => {
  test("prompt is minimal and carries the question", () => {
    const p = buildPrompt("What is the capital of France?")
    expect(p).toContain("What is the capital of France?")
    expect(p.length).toBeLessThan(500)
  })
  test("parse formatted answer", () => {
    expect(parseAnswer("A: Paris\nC: sure")).toEqual({answer: "Paris", confidence: "sure"})
    expect(parseAnswer("A: B — Helium\nC: likely")).toEqual({
      answer: "B — Helium",
      confidence: "likely",
    })
  })
  test("parse unformatted best-effort, never empty", () => {
    expect(parseAnswer("Jupiter").answer).toBe("Jupiter")
    expect(parseAnswer("").answer.length).toBeGreaterThan(0)
    expect(parseAnswer("A: **Saturn**\nC: guess").confidence).toBe("guess")
  })
})

describe("lens rendering", () => {
  test("answer first, question echo, no marker when sure, one page", () => {
    const pages = answerLensPages(
      {answer: "Paris", confidence: "sure"},
      "What is the capital of France?",
      46,
    )
    expect(pages.length).toBe(1)
    expect(pages[0].split("\n")[0]).toContain("Paris")
    expect(pages[0]).toContain("Q: What is the capital")
    expect(pages[0]).not.toContain("~")
    expect(pages[0].split("\n").length).toBeLessThanOrEqual(5)
  })
  test("uncertainty marker shown", () => {
    const pages = answerLensPages({answer: "1889", confidence: "guess"}, "When?", 46)
    expect(pages[0]).toContain("~ guess")
  })
  test("thinking text", () => {
    expect(thinkingLensText("What is the capital of France?", 46)).toContain("Thinking")
  })
})

describe("auto-delete retention", () => {
  const now = 1_000_000_000
  const items = [{at: now - 11 * 60_000}, {at: now - 5 * 60_000}, {at: now - 1000}]
  test("10 minutes default", () => {
    expect(pruneByRetention(items, 10, now).length).toBe(2)
  })
  test("2 minutes", () => {
    expect(pruneByRetention(items, 2, now).length).toBe(1)
  })
  test("don't keep drops covered and anything over 2 minutes", () => {
    expect(pruneByRetention(items, 0, now, now - 2000).length).toBe(1)
    expect(pruneByRetention(items, 0, now, now).length).toBe(0)
  })
})
