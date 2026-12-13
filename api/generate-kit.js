function cleanText(value) {
  return String(value || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((line) => !/^\s*(Subject|Level|Target Use|Testing Tip)\s*:/i.test(line))
    .filter((line) => !/^(published\s*:|global environmental assessment series|climate policy\s*&?\s*science division)$/i.test(line))
    .filter((line) => !/^page\s+\d+$/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeKit(kit, title) {
  if (!kit || typeof kit !== "object" || Array.isArray(kit)) return null;
  const clean = (value, fallback = "") => String(value ?? fallback).replace(/\s+/g, " ").trim();
  const asArray = (value) => Array.isArray(value) ? value : [];

  const chapters = asArray(kit.chapters)
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .slice(0, 6)
    .map((chapter, index) => ({
      id: clean(chapter.id, `chapter-${index + 1}`) || `chapter-${index + 1}`,
      title: clean(chapter.title, `Topic ${index + 1}`) || `Topic ${index + 1}`,
      summary: clean(chapter.summary).slice(0, 420),
      keyPoints: asArray(chapter.keyPoints).map((point) => clean(point)).filter(Boolean).slice(0, 4),
      objective: clean(chapter.objective).slice(0, 220),
    }));

  const normalizedCards = asArray(kit.flashcards)
    .filter((card) => card && typeof card === "object" && !Array.isArray(card))
    .slice(0, 100)
    .map((card, index) => ({
      id: clean(card.id, `f${index + 1}`) || `f${index + 1}`,
      chapterId: clean(card.chapterId, chapters[0]?.id || ""),
      front: clean(card.front ?? card.question ?? card.term),
      back: clean(card.back ?? card.answer ?? card.definition),
      hint: clean(card.hint, "Recall the concept before revealing the answer."),
    }))
    .filter((card) => card.front || card.back);

  const normalizedQuestions = asArray(kit.questions)
    .filter((question) => question && typeof question === "object" && !Array.isArray(question))
    .slice(0, 50)
    .map((question, index) => {
      const options = asArray(question.options ?? question.choices)
        .map((option) => clean(typeof option === "object" ? option?.text ?? option?.label : option))
        .filter(Boolean);
      const rawAnswer = question.answer ?? question.correctAnswer ?? question.correctOption ?? 0;
      let answer = typeof rawAnswer === "number" ? rawAnswer : options.indexOf(clean(rawAnswer));
      if (!Number.isInteger(answer) || answer < 0 || answer >= Math.max(options.length, 1)) answer = 0;
      return {
        id: clean(question.id, `q${index + 1}`) || `q${index + 1}`,
        chapterId: clean(question.chapterId, chapters[0]?.id || ""),
        prompt: clean(question.prompt ?? question.question ?? question.text),
        options,
        answer,
        explanation: clean(question.explanation ?? question.rationale),
        difficulty: clean(question.difficulty, "standard") || "standard",
      };
    })
    .filter((question) => question.prompt || question.options.length || question.explanation);

  const normalizedPlan = asArray(kit.reviewPlan ?? kit.studyPlan)
    .filter((day) => day && typeof day === "object" && !Array.isArray(day))
    .slice(0, 30)
    .map((day, index) => ({
      day: Number.isFinite(Number(day.day)) && Number(day.day) > 0 ? Number(day.day) : index + 1,
      label: clean(day.label, `Day ${index + 1}`) || `Day ${index + 1}`,
      focus: clean(day.focus ?? day.title ?? day.topic),
      tasks: asArray(day.tasks ?? day.activities).map((task) => clean(typeof task === "object" ? task?.text ?? task?.title : task)).filter(Boolean),
      minutes: Number.isFinite(Number(day.minutes ?? day.duration)) && Number(day.minutes ?? day.duration) >= 0
        ? Number(day.minutes ?? day.duration)
        : 0,
    }))
    .filter((day) => day.focus || day.tasks.length || day.label);

  const overview = clean(kit.overview ?? kit.description).slice(0, 500);
  const hasUsableContent =
    normalizedCards.some((card) => card.front || card.back) ||
    normalizedQuestions.some((question) => question.prompt || question.options.length) ||
    normalizedPlan.some((day) => day.focus || day.tasks.length) ||
    chapters.some((chapter) => chapter.title || chapter.summary || chapter.keyPoints.length);
  if (!hasUsableContent) {
    console.error("[Groq] Quality check failed: parsed JSON contained no usable study content.", {
      topLevelKeys: Object.keys(kit),
      chapters: chapters.length,
      flashcards: normalizedCards.length,
      questions: normalizedQuestions.length,
      reviewPlanItems: normalizedPlan.length,
      overviewPresent: Boolean(overview),
      expectedFields: ["title", "courseLabel", "overview", "chapters", "reviewPlan", "questions", "flashcards"],
      missingFields: ["title", "courseLabel", "overview", "chapters", "reviewPlan", "questions", "flashcards"].filter((field) => !(field in kit)),
    });
    return null;
  }

  return {
    title: clean(kit.title, title) || title,
    courseLabel: clean(kit.courseLabel, "Personal study space") || "Personal study space",
    overview,
    chapters,
    reviewPlan: normalizedPlan,
    questions: normalizedQuestions,
    flashcards: normalizedCards,
  };
}

function parseGroqJson(content) {
  if (typeof content !== "string" || !content.trim()) throw new Error("Groq returned no content.");
  const stripped = content.replace(/^\uFEFF/, "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const firstObject = stripped.indexOf("{");
    const lastObject = stripped.lastIndexOf("}");
    if (firstObject < 0 || lastObject <= firstObject) throw new Error("Groq returned content that could not be parsed as JSON.");
    try {
      return JSON.parse(stripped.slice(firstObject, lastObject + 1));
    } catch {
      throw new Error("Groq returned content that could not be parsed as JSON.");
    }
  }
}

function shuffleAnswers(kit) {
  return {
    ...kit,
    questions: (kit.questions || []).map((question) => {
      if (!Array.isArray(question.options) || question.options.length < 2) return question;
      const correct = question.options[question.answer] || question.options[0];
      const options = [...question.options];
      for (let i = options.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [options[i], options[j]] = [options[j], options[i]];
      }
      return { ...question, options, answer: Math.max(0, options.indexOf(correct)) };
    }),
  };
}

function buildReviewPlan(chapters, days) {
  return Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    label: i === 0 ? "Start here" : i === days - 1 ? "Ready check" : `Review ${i + 1}`,
    focus: chapters[i % chapters.length].title,
    tasks: i === 0
      ? ["Read the overview and chapter summaries", "Recall the three biggest ideas"]
      : i === days - 1
        ? ["Review your weak spots", "Take the practice exam"]
        : ["Review the key points", "Test yourself with flashcards"],
    minutes: i === days - 1 ? 35 : 25,
  }));
}

async function generateWithGroq(title, source, syllabus, planDays, overviewLevel = "standard") {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured in Vercel.");

  const level = ["beginner", "standard", "advanced"].includes(overviewLevel) ? overviewLevel : "standard";
  const levelInstructions = {
    beginner: `Use beginner-friendly language. Assume the student may not know specialized vocabulary. When a necessary academic term appears, explain it in plain language the first time. Prefer concrete wording and short sentences. Do not remove important concepts just because they are difficult.`,
    standard: `Use normal academic language appropriate for a student studying the subject. Explain uncommon or specialized terms briefly when needed.`,
    advanced: `Use precise subject-specific terminology and include useful nuance, relationships, and distinctions. Assume the student already understands the basic vocabulary.`,
  }[level];

  const requestBody = {
      model: "openai/gpt-oss-20b",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You are a JSON generator. You return only valid raw JSON. No markdown. No explanation. No code fences. Only JSON.",
        },
        {
          role: "user",
          content: `Create the study kit now. You are an expert educational content designer. Understand the source before creating the study kit; do not copy, concatenate, or rearrange source chunks.

OUTPUT CONTRACT — FOLLOW EXACTLY:
- Return ONLY one raw JSON object. No Markdown, no code fences, no explanation, no preamble, no text before or after the JSON.
- Every top-level field and every nested field shown in the schema/example below is REQUIRED. Never omit a field, even when its value is empty. Use "" for an empty string, [] for an empty array, and 0 for a numeric value when appropriate.
- Use exactly these top-level keys: title, courseLabel, overview, chapters, reviewPlan, questions, flashcards.
- Match the example's property names and value types exactly. Do not add alternate property names.
- All field values must be plain text or the specified JSON primitive/array/object types. No Markdown, HTML, SVG, XML, or UI markup inside fields.

EXACT REQUIRED JSON STRUCTURE:
{
  "title": "Student study kit title",
  "courseLabel": "Subject or course",
  "overview": "A concise 1–2 sentence overview.",
  "chapters": [
    {
      "id": "chapter-1",
      "title": "Concept name",
      "summary": "An original explanation of the concept.",
      "keyPoints": ["Supported key point"],
      "objective": "What the student should understand"
    }
  ],
  "reviewPlan": [
    {
      "day": 1,
      "label": "Day 1",
      "focus": "Concept to review",
      "tasks": ["Specific study task"],
      "minutes": 25
    }
  ],
  "questions": [
    {
      "id": "q1",
      "chapterId": "chapter-1",
      "prompt": "A question testing understanding",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "answer": 0,
      "explanation": "Why the correct answer is correct",
      "difficulty": "standard"
    }
  ],
  "flashcards": [
    {
      "id": "f1",
      "chapterId": "chapter-1",
      "front": "A specific recall question",
      "back": "A concise, accurate answer",
      "hint": "A useful clue"
    }
  ]
}

CONTENT RULES:
- The requested explanation level is: ${level.toUpperCase()}.
- ${levelInstructions}
- Ignore cover-page metadata, publication details, repeated headers/footers, page numbers, navigation text, and decorative text.
- Never create a flashcard about the document title, publication year, publisher, series, author, or "main idea of [document]".
- The overview must synthesize the whole lecture in exactly 1–2 concise sentences and at most 70 words.
- Identify 3–6 real concepts taught by the source. Chapter titles must name those concepts.
- Each chapter summary must explain the concept in your own words. Key points must be facts, mechanisms, relationships, causes/effects, examples, or distinctions supported by the source.
- Create 2–4 flashcards for each chapter. Every front must be a specific question testing a concept, mechanism, relationship, comparison, cause/effect, or important fact.
- Every flashcard back must directly answer its question in 1–3 concise sentences.
- Practice questions must test understanding, not document structure. Provide four options and an integer answer index from 0 through 3.
- Ignore headings or labels as answers. If PDF extraction mixed columns, reconstruct meaning from context.
- Use ONLY information supported by the source. Do not invent facts.
- Return all required arrays and all required object properties, even if an array must be empty. Prefer populated content whenever the source supports it.

Student title: ${title}
Plan length: ${planDays} days
Requested explanation level: ${level}
Syllabus: ${syllabus || "Not provided"}

SOURCE MATERIAL START
${source.slice(0, 50000)}
SOURCE MATERIAL END

First identify the concepts mentally. Then write original teaching-oriented content. The final flashcards must test knowledge from those concepts, not the file itself.`,
        },
      ],
    };
  console.log("[Groq] Full prompt/messages sent to Groq:", JSON.stringify(requestBody.messages, null, 2));
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Groq HTTP ${response.status}: ${body.slice(0, 300)}`);
  }
  const rawResponse = await response.text();
  console.log("[Groq] Raw HTTP response string before JSON parsing:", rawResponse);
  let data;
  try {
    data = JSON.parse(rawResponse);
  } catch (error) {
    console.error("[Groq] Failed to parse raw HTTP response JSON:", error instanceof Error ? error.message : error);
    throw error;
  }
  console.log("[Groq] Raw completion response:", JSON.stringify(data));
  const content = data?.choices?.[0]?.message?.content;
  console.log("[Groq] Raw message content before validation:", content);
  if (!content) {
    console.error("[Groq] Quality check failed: choices[0].message.content is missing or empty.", {
      responseKeys: data && typeof data === "object" ? Object.keys(data) : [],
      choicesPresent: Array.isArray(data?.choices),
      firstChoiceKeys: data?.choices?.[0] && typeof data.choices[0] === "object" ? Object.keys(data.choices[0]) : [],
      messageKeys: data?.choices?.[0]?.message && typeof data.choices[0].message === "object" ? Object.keys(data.choices[0].message) : [],
    });
    throw new Error("Groq returned no content.");
  }
  try {
    const parsed = parseGroqJson(content);
    console.log("[Groq] JSON parsing succeeded. Top-level keys:", parsed && typeof parsed === "object" ? Object.keys(parsed) : []);
    return parsed;
  } catch (error) {
    console.error("[Groq] JSON parse/quality check failed:", error instanceof Error ? error.message : error);
    throw error;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  const input = req.body || {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const materials = Array.isArray(input.materials) ? input.materials : [];
  const source = cleanText(materials.map((m) => m?.text || "").join("\n\n")).slice(0, 50000);
  const planDays = Math.max(1, Math.min(30, Number(input.planDays) || 7));
  const syllabus = typeof input.syllabus === "string" ? input.syllabus : "";
  const overviewLevel = typeof input.overviewLevel === "string" ? input.overviewLevel.toLowerCase() : "standard";
  const materialType = ["flashcards", "quiz"].includes(input.materialType) ? input.materialType : "";

  if (!title || !source) return res.status(400).json({ error: "Add a title and at least one valid material." });
  if (source.length < 200) {
    console.log("[Groq] Skipping generation: extracted source is below the 200-character minimum.", { characterCount: source.length });
    return res.status(400).json({
      code: "INSUFFICIENT_CONTENT",
      error: "Not enough content to generate study material. Try using a longer document.",
    });
  }

  try {
    let kit = null;
    let lastError = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        console.log(`[Groq] Starting study-kit generation attempt ${attempt}/3.`);
        const generated = await generateWithGroq(title, source, syllabus, planDays, overviewLevel);
        console.log("[Groq] Data immediately before quality check:", JSON.stringify(generated, null, 2));
        kit = normalizeKit(generated, title);
        if (kit && materialType === "flashcards" && kit.flashcards.filter((card) => card.front && card.back).length < 3) {
          console.error("[Groq] Study material quality check failed: fewer than three complete flashcards.");
          kit = null;
        }
        if (kit && materialType === "quiz" && kit.questions.filter((question) => question.prompt && question.options.length >= 2 && question.answer >= 0 && question.answer < question.options.length).length < 3) {
          console.error("[Groq] Study material quality check failed: fewer than three valid quiz questions.");
          kit = null;
        }
        if (kit) {
          console.log(`[Groq] Study-kit generation attempt ${attempt}/3 passed validation.`);
          break;
        }
        lastError = new Error("Groq returned no usable study content or did not meet the requested interactive material format.");
        console.error(`[Groq] Quality check failed on attempt ${attempt}/3:`, lastError.message);
      } catch (error) {
        lastError = error;
        console.error(`[Groq] Generation attempt ${attempt}/3 failed:`, error instanceof Error ? error.message : error);
      }
    }

    if (!kit) {
      throw lastError || new Error("Groq could not generate usable study content after 3 attempts.");
    }

    if (kit.chapters.length && !kit.reviewPlan.length) {
      kit.reviewPlan = buildReviewPlan(kit.chapters, planDays);
    }
    return res.status(200).json(shuffleAnswers(kit));
  } catch (error) {
    console.error("Study kit generation failed:", error);
    return res.status(502).json({ error: "Generation failed. Please try again." });
  }
}
