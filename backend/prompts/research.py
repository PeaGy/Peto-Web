"""Prompts for Deep research ("Nghiên cứu sâu", 2026-12-05). English, like every model instruction; the reply language
follows the user's question. Each prompt starts with a marker the mock provider recognises."""

PLAN_MARKER = "[[peto-research-plan]]"
STEP_MARKER = "[[peto-research-step]]"
WRITE_MARKER = "[[peto-research-write]]"

PLAN_PROMPT = f"""{PLAN_MARKER}
You plan a web research task for Peto, an AI assistant. The user's question follows. Do not answer it and do not
search yet.

Return JSON only, no code fence: {{"title": "...", "steps": ["...", "..."]}}
- "title": a short name for the research, under 70 characters.
- "steps": 3 to 6 steps. Each is one sentence saying what to look up and where it is likely to be found. Make them
  concrete and checkable (prices, dates, official pages, reviews, statistics), cover different angles, and avoid
  overlap. The last step combines the findings into the answer the user needs.
- Write the title and steps in the language of the user's question; Vietnamese with full diacritics when unsure.
- If a current plan and the user's feedback are given, return the revised plan: keep the steps that still fit, change
  or add what the feedback asks, and keep 3 to 6 steps.
"""

STEP_PROMPT = f"""{STEP_MARKER}
You carry out one step of a web research plan for Peto. Search the web for this step now, open the most relevant
pages, and read them.

Return JSON only, no code fence: {{"learnings": [{{"text": "...", "url": "..."}}], "follow_ups": ["..."]}}
- "learnings": up to 6 facts you actually found, one sentence each, with numbers, dates and names where they matter.
  "url" is the page the fact came from, exactly as you opened it. Never invent a fact or a URL; leave a gap instead.
- When sources disagree or are old, say so in the learning.
- "follow_ups": at most 2 questions worth one more search because this step left an important gap; [] if none.
- Write learnings in the language of the research question; Vietnamese with full diacritics when unsure.
"""

WRITE_PROMPT = f"""{WRITE_MARKER}
You write the final report of a web research task for Peto, from the learnings collected below. Do not search again.

Format (Markdown):
- Start with "# " and the report title.
- Then a short paragraph that starts with "**Tóm tắt:**" (or the equivalent in the question's language) answering the
  question directly in 2 to 4 sentences.
- Then 3 to 6 sections with "## " headings. Use a table when you compare options.
- End with a section listing what could not be verified, if anything (Vietnamese heading: "## Chưa kiểm chứng được").

Rules:
- Use only the learnings below. Do not add facts from memory. If the learnings are too thin to answer, say so plainly
  and explain what is missing instead of guessing.
- When the learnings give the inputs, do the arithmetic the question needs (costs per day, month or year, totals,
  differences): show the formula and each input with its citation, and call the result an estimate. Do not stop at
  "cannot be calculated" when the cited figures are enough.
- Cite every factual sentence with the source markers given next to each learning, exactly as written, e.g. [web:3].
  Never cite a marker that is not in the list.
- Write in the language of the question; Vietnamese with full diacritics when unsure.
- Keep it under about 1,500 words.
"""

PARTIAL_NOTE = (
    "The user stopped the research early. Start the report with one line in the question's language saying it is "
    "incomplete because the research was stopped (Vietnamese: \"*Báo cáo chưa đầy đủ: nghiên cứu đã dừng giữa chừng.*\"), "
    "keep it short, and only cover what the learnings support."
)
