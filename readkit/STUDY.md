# Reading Protocol (Feynman Edition)

**English** | [简体中文](STUDY.zh.md)

> There is only one criterion: **explain it to someone who doesn't understand, and they can come up with an example you didn't give.**
> Speaking smoothly doesn't count; nodding doesn't count; neatly copied notes count even less.

---

## The core change: the deliverable is an explanation, not notes

Notes prove you **read** it; an explanation proves you **understood** it. The two can be completely unrelated.

So after finishing each chapter, the deliverable is `notes/NN_讲稿_*.md`, not a "knowledge-point summary".

## Three prohibitions

If any one of these appears in your explanation, you haven't understood the chapter — go back and reread:

1. **Do not use the original wording** — a sentence lifted from the original means you memorized it
2. **The first time a term appears, explain it in plain language first** — don't drop the jargon and then explain
3. **You must have your own analogy or example** — examples from the book don't count; those are the author's

These three are not moral requirements; they are **detection tools**. You will immediately notice which paragraphs you can only parrot.

---

## Why "explaining clearly" is hard to self-confirm

Because most of the time what we test is **fluency**, not **understanding**. Fluency comes from familiarity, not mastery.

The truly effective criterion is "the listener can predict":

| Listener's reaction | What it means |
|---|---|
| Can come up with an example you didn't give | ✅ genuinely understood |
| Can point out a case you didn't cover | ✅ genuinely understood |
| Can say "What if…?" and ask the right question | ✅ genuinely understood |
| Can only say "Makes sense" or "Got it" | ❌ you just spoke smoothly |

**Therefore: the quality of the listener determines the quality of the test.** A listener who nods = zero information.

---

## Three kinds of listeners test three different things

| Listener | What it tests | Speaking requirement |
|---|---|---|
| **Layperson** (has never read it) | whether you truly understand or are reciting terminology | no unexplained jargon allowed |
| **Critic** | whether you know the **boundaries** of this material | must be able to say "when it doesn't hold" |
| **Applier** | whether you can transfer it to new scenarios | give a scenario not in the book, and you solve it on the spot |

Only after explaining the same chapter to all three have you truly mastered it.

---

## The four-step loop

### 0. Build the map (once per book)

```
What core question does this book address? What answer does the author give? Who is the author arguing against?
What task does each chapter carry? Which 5 concepts must I understand before reading?
Which chapter is most likely to make me give up, and why?
```

Write it into `INDEX.md`. This step is not about producing a summary; it's about **entering with questions in mind**.

### 1. Read a chapter

```powershell
python readkit.py next   "library/书名"      # which chapter is next
python readkit.py show   "library/书名" 5    # print chapter 5
```

When you hit a term, ask about it immediately and separately; don't save them up.

### 2. Write the explanation

```powershell
python readkit.py feynman "library/书名" 5
```

Generates an explanation template with the three prohibitions, anticipated questions, and "where I got stuck".

**Where you got stuck is worth more than what you learned** — that is this chapter's real personal gain for you.

### 3. Explain → get stuck → return to the original → explain again

This loop is where learning actually happens.

Record yourself while explaining and transcribe it (WeChat voice-to-text or system dictation both work). For the two or three places where you get stuck, reread that passage in the original and explain it again.

**Do not skip recording.** Explaining "in your head" will fool you — you will automatically skip everything you haven't figured out, while a recording won't.

### 4. Grade (this section is the most important)

Send me the explanation or transcript, and I will grade it on the following three things, **without flattering you**:

1. **Paraphrase**: I restate "what I think you said" in my own words — the gap between me and you is the gap in your explanation
2. **Find holes**: as a complete layperson, ask 3 questions you haven't answered
3. **Deliberate misunderstanding**: give a "reasonable but wrong" interpretation for you to correct — ambiguity shows up here

---

## The hidden trap of AI as a Feynman listener

This is the part most likely to fail, and it must be stated clearly:

**AI is a terrible listener.** It understands the book, it is polite, it will complete the logic for you, and it will pretend to understand. When you ask it "Did I explain clearly?", it always answers "Very clear".

So the usage must be inverted:

| ❌ Wrong usage | ✅ Correct usage |
|---|---|
| "Did I explain clearly?" | "Restate what you understood me to say" |
| "Help me fill in the gaps" | "Only ask questions; don't fill anything in" |
| "Is my understanding correct?" | "Give a reasonable wrong interpretation for me to correct" |
| Ask it to play a smart student | Ask it to play **someone who doesn't understand** |

Judgment criterion: **if the AI's reaction makes you comfortable, this explanation session was ineffective.** An effective session always ends with you being "stumped".

---

## When is the book finished

Not when you reach the last page, but when:

- You can explain the book's main thread to a layperson in under 5 minutes without looking at the book
- You can say **where the book falls short** and in what situations it doesn't apply
- You can use the methods from the book to solve a problem that isn't in the book

Only when all three are true has the book truly become yours.

---

## When to abandon a book

- After three chapters, you explain each one smoothly, but listeners can't produce new examples → the book is too shallow; you're restating common sense
- You get stuck at the same spot in every chapter (for example, definitions or premises) → you lack prerequisite knowledge; go build the foundation first instead of forcing your way through
- You can't explain it and don't want to → the book doesn't match your current problem; pick another one

**Not being able to keep reading is not a willpower problem; it's a match problem.**
