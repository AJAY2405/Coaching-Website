import Test from "../models/test_model.js";
import Result from "../models/Result.js";
import cloudinary from "../utils/cloudinary.js";
import getDataUri from "../utils/datauri.js";
import { PDFParse } from "pdf-parse";

// Create test with optional question images
export const createTest = async (req, res) => {
  try {
    let { title, description, teacher, questions, duration } = req.body;

    // parse JSON string if frontend sends it as form-data
    if (typeof questions === "string") {
      questions = JSON.parse(questions);
    }

    const parsedDuration = Number(duration);
    const finalDuration =
      Number.isFinite(parsedDuration) && parsedDuration > 0
        ? parsedDuration
        : undefined;

    if (req.files && req.files["images"]) {
      const uploadedImages = await Promise.all(
        req.files["images"].map(async (file) => {
          const fileUri = getDataUri(file);
          const upload = await cloudinary.uploader.upload(fileUri.content, {
            folder: "tests/questions",
          });
          return upload.secure_url;
        }),
      );

      questions = questions.map((q, index) => ({
        ...q,
        image: uploadedImages[index] || null,
      }));
    }

    const test = new Test({
      title,
      description,
      teacher,
      questions,
      duration: finalDuration,
    });

    await test.save();
    res.status(201).json({ message: "Test created successfully", test });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: error.message });
  }
};

// Get all tests
export const getAllTests = async (req, res) => {
  try {
    const tests = await Test.find().lean();
    res.json(tests);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get tests by teacher
export const getTestsByTeacher = async (req, res) => {
  try {
    const { teacherId } = req.params;
    const tests = await Test.find({ teacher: teacherId }).lean();
    res.json({ tests });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// Get a single test by id (used to pre-fill the edit form)
export const getTestById = async (req, res) => {
  try {
    const { id } = req.params;
    const test = await Test.findById(id).lean();
    if (!test) {
      return res.status(404).json({ message: "Test not found" });
    }
    res.status(200).json({ test });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// Update a test (title, description, questions, optionally new images)
export const updateTest = async (req, res) => {
  try {
    const { id } = req.params;
    let { title, description, questions, duration } = req.body;

    if (typeof questions === "string") {
      questions = JSON.parse(questions);
    }

    // only touch duration if it was actually sent in the update
    const updatePayload = { title, description, questions };
    if (duration !== undefined && duration !== "") {
      const parsedDuration = Number(duration);
      if (Number.isFinite(parsedDuration) && parsedDuration > 0) {
        updatePayload.duration = parsedDuration;
      }
    }

    // handle any newly uploaded images (optional, matched by index like createTest)
    if (req.files && req.files["images"]) {
      const uploadedImages = await Promise.all(
        req.files["images"].map(async (file) => {
          const fileUri = getDataUri(file);
          const upload = await cloudinary.uploader.upload(fileUri.content, {
            folder: "tests/questions",
          });
          return upload.secure_url;
        }),
      );

      let imgIndex = 0;
      questions = questions.map((q) => {
        // if question didn't already have an image and a new one was uploaded, attach it
        if (!q.image && uploadedImages[imgIndex]) {
          const img = uploadedImages[imgIndex];
          imgIndex += 1;
          return { ...q, image: img };
        }
        return q;
      });
      updatePayload.questions = questions;
    }

    const updatedTest = await Test.findByIdAndUpdate(id, updatePayload, {
      new: true,
      runValidators: true,
    });

    if (!updatedTest) {
      return res.status(404).json({ message: "Test not found" });
    }

    res
      .status(200)
      .json({ message: "Test updated successfully", test: updatedTest });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: error.message });
  }
};

// Delete a test
export const deleteTest = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await Test.findByIdAndDelete(id);

    if (!deleted) {
      return res.status(404).json({ message: "Test not found" });
    }

    res.status(200).json({ message: "Test deleted successfully" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// Get a single test for a student to take (correct answers stripped out)
export const getTestForStudent = async (req, res) => {
  try {
    const { id } = req.params;
    const test = await Test.findById(id).lean();

    if (!test) {
      return res.status(404).json({ message: "Test not found" });
    }

    // Strip correctAnswer so it's never sent to the client taking the test
    const safeTest = {
      _id: test._id,
      title: test.title,
      description: test.description,
      duration: test.duration,
      questions: test.questions.map((q) => ({
        _id: q._id,
        question: q.question,
        options: q.options,
        image: q.image || null,
      })),
    };

    res.status(200).json(safeTest);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// Submit a student's answers, score them, and save a Result
export const submitTestAnswer = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      answers,
      studentName,
      studentEmail,
      startedAt,
      tabSwitchLog,
      submissionReason,
    } = req.body;
    const normalizedEmail = (studentEmail || "").trim().toLowerCase();

    const test = await Test.findById(id).lean();
    if (!test) {
      return res.status(404).json({ message: "Test not found" });
    }

    const totalQuestions = test.questions.length;
    const studentAnswers = Array.isArray(answers) ? answers : [];
    let score = 0;

    test.questions.forEach((q, idx) => {
      if (studentAnswers[idx] && studentAnswers[idx] === q.correctAnswer) {
        score += 1;
      }
    });

    // ----- Timed exam + anti-cheat data -----
    const submittedAt = new Date();

    // Time taken (calculated on the server from the start time, max = test duration)
    let timeTakenSeconds = null;
    const started = new Date(startedAt);
    if (startedAt && !isNaN(started.getTime())) {
      const maxSeconds = (test.duration || 30) * 60;
      const taken = Math.round((submittedAt - started) / 1000);
      timeTakenSeconds = Math.min(Math.max(taken, 0), maxSeconds);
    }

    // Tab switch log (only valid dates, max 20 entries)
    const switchLog = (Array.isArray(tabSwitchLog) ? tabSwitchLog : [])
      .map((d) => new Date(d))
      .filter((d) => !isNaN(d.getTime()))
      .slice(0, 20);

    // How the test ended
    const reason = ["manual", "time_up", "tab_switch_limit"].includes(
      submissionReason,
    )
      ? submissionReason
      : "manual";

    const percentage = totalQuestions > 0 ? (score / totalQuestions) * 100 : 0;

    const result = await Result.create({
      test: test._id,
      studentName,
      studentEmail: normalizedEmail,
      score,
      percentage,
      submittedAt,
      answers: studentAnswers, // save the student's actual picks per question index, needed for review page
      timeTakenSeconds,
      tabSwitchCount: switchLog.length,
      tabSwitchLog: switchLog,
      submissionReason: reason,
    });

    res.status(201).json({
      totalQuestions,
      score,
      percentage,
      resultId: result._id,
      submittedAt,
      durationMinutes: test.duration || 30,
      timeTakenSeconds,
      tabSwitchCount: switchLog.length,
      submissionReason: reason,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// Get test submissions
export const getTestSubmissions = async (req, res) => {
  try {
    const { id } = req.params;
    const submissions = await Result.find({ test: id }).lean();
    res.status(200).json({ submissions });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};

// Get a full review of a student's attempt — questions, options,
// correct answers, and what the student actually picked, keyed by index.
export const getTestReview = async (req, res) => {
  try {
    const { resultId } = req.params;

    const result = await Result.findById(resultId).populate("test").lean();
    if (!result) {
      return res.status(404).json({ message: "Result not found" });
    }

    const test = result.test;
    if (!test) {
      return res.status(404).json({ message: "Associated test not found" });
    }

    const review = {
      testTitle: test.title,
      score: result.score,
      percentage: result.percentage,
      totalQuestions: test.questions.length,
      questions: test.questions.map((q, idx) => ({
        question: q.question,
        options: q.options,
        image: q.image || null,
        correctAnswer: q.correctAnswer,
        studentAnswer: result.answers?.[idx] ?? null, // null = unanswered
      })),
    };

    res.status(200).json(review);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};

// =====================================================================
//  PDF PARSING (Groq AI first, regex fallback)
// =====================================================================

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

const SYSTEM_PROMPT = `You extract multiple-choice questions from exam text.
Return ONLY a JSON object in this exact shape:
{"questions":[{"question":"string","options":{"A":"string","B":"string","C":"string","D":"string"},"correctAnswer":"A|B|C|D"}]}
Rules:
- Keep the original wording of questions and options. Do not invent questions.
- Remove numbering/prefixes like "1." or "A)" from the text values.
- If the text marks the answer (e.g. "Answer: B"), use it.
- If no answer is marked, choose the most likely correct option yourself.
- If a question has fewer than 4 options, leave the missing ones as "".
- Ignore headers, footers, page numbers and instructions.`;

// Split long text into chunks on line boundaries so we stay within model limits
function chunkText(text, maxChars = 10000) {
  const lines = text.split(/\r?\n/);
  const chunks = [];
  let current = "";
  for (const line of lines) {
    if ((current + "\n" + line).length > maxChars && current) {
      chunks.push(current);
      current = line;
    } else {
      current += (current ? "\n" : "") + line;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

// Clean and validate whatever the model returned
function normalizeQuestions(list) {
  return list
    .map((q) => {
      const options = { A: "", B: "", C: "", D: "" };
      for (const k of ["A", "B", "C", "D"]) {
        options[k] = String(q?.options?.[k] ?? "").trim();
      }
      const correct = String(q?.correctAnswer ?? "").trim().toUpperCase();
      return {
        question: String(q?.question ?? "").trim(),
        options,
        correctAnswer: ["A", "B", "C", "D"].includes(correct) ? correct : "",
      };
    })
    .filter(
      (q) =>
        q.question &&
        Object.values(q.options).filter((v) => v !== "").length >= 2,
    );
}

// Send the PDF text to Groq and get structured questions back
async function extractQuestionsWithGroq(text) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");

  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const all = [];

  // sequential to avoid rate limits
  for (const chunk of chunkText(text)) {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: chunk },
        ],
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`Groq API ${response.status}: ${errBody}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    const parsed = JSON.parse(content);
    if (Array.isArray(parsed.questions)) all.push(...parsed.questions);
  }

  return normalizeQuestions(all);
}

// =====================================================================
//  RAG: GENERATE NEW QUESTIONS FROM A STUDY-MATERIAL PDF
//  chunk -> index (BM25) -> retrieve -> generate (Groq) -> validate
// =====================================================================

const STOPWORDS = new Set(
  "the and for are but not you all any can had her was one our out has have this that with from they will what when which their there been were said each she how its who into than them then these those about would could should also other more some such only over very just like".split(
    " ",
  ),
);

const tokenize = (s) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));

// 1) CHUNK: overlapping chunks so facts on a boundary are not lost
function chunkWithOverlap(text, size = 1500, overlap = 200) {
  const clean = text.replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  const chunks = [];
  for (let i = 0; i < clean.length; i += size - overlap) {
    const piece = clean.slice(i, i + size).trim();
    if (piece.length > 100) chunks.push(piece);
  }
  return chunks;
}

// 2) INDEX: build a small in-memory BM25 index
function buildBM25(chunks) {
  const docs = chunks.map((c) => tokenize(c));
  const df = new Map();
  docs.forEach((tokens) => {
    new Set(tokens).forEach((t) => df.set(t, (df.get(t) || 0) + 1));
  });
  const avgdl = docs.reduce((a, d) => a + d.length, 0) / (docs.length || 1);
  return { docs, df, avgdl, N: docs.length };
}

// 3) RETRIEVE: top-k chunk indices for a query
function retrieve(index, query, k = 6) {
  const k1 = 1.5;
  const b = 0.75;
  const qTokens = [...new Set(tokenize(query))];
  const scores = index.docs.map((tokens, i) => {
    const tf = new Map();
    tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    let score = 0;
    for (const q of qTokens) {
      const f = tf.get(q);
      if (!f) continue;
      const n = index.df.get(q) || 0;
      const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
      score +=
        idf *
        ((f * (k1 + 1)) /
          (f + k1 * (1 - b + (b * tokens.length) / index.avgdl)));
    }
    return { i, score };
  });
  return scores
    .filter((s) => s.score > 0)
    .sort((a, z) => z.score - a.score)
    .slice(0, k)
    .map((s) => s.i);
}

// Pick up to `max` chunks spread evenly across a list of indices
function sampleEvenly(arr, max) {
  if (arr.length <= max) return arr;
  const step = arr.length / max;
  return Array.from({ length: max }, (_, i) => arr[Math.floor(i * step)]);
}

function buildGeneratePrompt(count, difficulty) {
  return `You are an exam setter. Using ONLY the CONTEXT provided by the user, write exactly ${count} multiple-choice questions (difficulty: ${difficulty}).
Return ONLY a JSON object in this exact shape:
{"questions":[{"question":"string","options":{"A":"string","B":"string","C":"string","D":"string"},"correctAnswer":"A|B|C|D"}]}
Rules:
- Every question must be answerable from the CONTEXT. Do not use outside knowledge.
- Exactly 4 options, only one clearly correct; distractors must be plausible.
- Vary the position of the correct answer across A, B, C and D.
- No numbering or "A)" prefixes inside the text values.
- Do not write questions about page numbers, authors or formatting.
- If the context lacks enough material, return fewer questions rather than inventing facts.`;
}

// 4) GENERATE: send retrieved context to Groq
async function generateFromContext(context, count, difficulty) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

  const response = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: buildGeneratePrompt(count, difficulty) },
        { role: "user", content: `CONTEXT:\n${context}` },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Groq API ${response.status}: ${await response.text()}`);
  }
  const data = await response.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || "{}");
  return Array.isArray(parsed.questions) ? parsed.questions : [];
}

// Endpoint: POST multipart { pdf, numQuestions?, difficulty?, topic? }
// Reads a study-material PDF and GENERATES new MCQs from it using RAG.
export const generateQuestionsFromPdf = async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ message: "No PDF uploaded" });
    if (file.mimetype !== "application/pdf") {
      return res.status(400).json({ message: "Only PDF files are allowed" });
    }

    const numQuestions = Math.min(
      Math.max(parseInt(req.body.numQuestions, 10) || 10, 1),
      30,
    );
    const difficulty = ["easy", "medium", "hard"].includes(req.body.difficulty)
      ? req.body.difficulty
      : "medium";
    const topic = (req.body.topic || "").trim();

    // extract text
    const parser = new PDFParse({ data: file.buffer });
    const textResult = await parser.getText();
    await parser.destroy();
    const text = textResult.text || "";
    if (!text.trim()) {
      return res.status(422).json({
        message:
          "No readable text found in this PDF (it may be a scanned image).",
      });
    }

    // chunk + index
    const chunks = chunkWithOverlap(text);
    if (chunks.length === 0) {
      return res.status(422).json({ message: "PDF has too little content." });
    }
    const index = buildBM25(chunks);

    // split work into batches of ~5 questions, each with its own context
    const BATCH = 5;
    const batches = Math.ceil(numQuestions / BATCH);
    const CHUNKS_PER_BATCH = 3;

    const contextGroups = [];
    if (topic) {
      // RAG retrieval: most relevant chunks for the teacher's topic
      const top = retrieve(index, topic, batches * CHUNKS_PER_BATCH);
      if (top.length === 0) {
        return res.status(422).json({
          message: `Could not find "${topic}" in this PDF.`,
        });
      }
      for (let i = 0; i < batches; i++) {
        const group = top.slice(
          i * CHUNKS_PER_BATCH,
          (i + 1) * CHUNKS_PER_BATCH,
        );
        contextGroups.push(
          group.length ? group : top.slice(0, CHUNKS_PER_BATCH),
        );
      }
    } else {
      // no topic: cover the whole document, one section per batch
      const all = chunks.map((_, i) => i);
      const per = Math.ceil(all.length / batches);
      for (let i = 0; i < batches; i++) {
        const section = all.slice(i * per, (i + 1) * per);
        if (section.length) {
          contextGroups.push(sampleEvenly(section, CHUNKS_PER_BATCH));
        }
      }
    }

    // generate sequentially to avoid rate limits
    const collected = [];
    let remaining = numQuestions;
    for (const group of contextGroups) {
      if (remaining <= 0) break;
      const count = Math.min(BATCH, remaining);
      const context = group.map((i) => chunks[i]).join("\n\n---\n\n");
      try {
        const raw = await generateFromContext(context, count, difficulty);
        const good = normalizeQuestions(raw).filter(
          (q) =>
            q.correctAnswer &&
            q.options[q.correctAnswer] &&
            Object.values(q.options).every((v) => v !== ""),
        );
        collected.push(...good);
        remaining -= good.length;
      } catch (err) {
        console.error("Generation batch failed:", err.message);
      }
    }

    // de-duplicate by question text
    const seen = new Set();
    const questions = collected
      .filter((q) => {
        const key = q.question.toLowerCase().replace(/\W+/g, " ");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, numQuestions);

    if (questions.length === 0) {
      return res.status(422).json({
        message:
          "AI could not generate questions from this PDF. Try another file or topic.",
      });
    }

    res.status(200).json({ questions, method: "rag-generate" });
  } catch (error) {
    console.error("Generate from PDF error:", error);
    res.status(500).json({ message: "Failed to generate questions" });
  }
};

// Extract questions that are ALREADY WRITTEN in an uploaded PDF
export const parseTestPdf = async (req, res) => {
  try {
    const file = req.file;

    if (!file) {
      return res.status(400).json({ message: "No PDF uploaded" });
    }
    if (file.mimetype !== "application/pdf") {
      return res.status(400).json({ message: "Only PDF files are allowed" });
    }

    // pdf-parse v2 exposes a class — must be instantiated with `new`,
    // then text is read via .getText(), not by calling PDFParse() directly.
    const parser = new PDFParse({ data: file.buffer });
    const textResult = await parser.getText();
    await parser.destroy();

    const text = textResult.text || "";
    if (!text.trim()) {
      return res.status(422).json({
        message:
          "No readable text found in this PDF (it may be a scanned image).",
      });
    }

    let questions = [];
    let method = "ai";
    let aiErrorMessage = "";

    try {
      questions = await extractQuestionsWithGroq(text);
    } catch (aiError) {
      aiErrorMessage = aiError.message;
      console.error(
        "Groq parse failed, falling back to regex:",
        aiError.message,
      );
    }

    // fall back to the regex parser if AI failed or found nothing
    if (questions.length === 0) {
      method = "regex";
      questions = extractQuestionsFromText(text);
    }

    if (questions.length === 0) {
      return res.status(422).json({
        message:
          "Could not detect any questions in this PDF. Make sure it follows the format: '1. Question' / 'A) option' / 'Answer: X'.",
      });
    }

    res.status(200).json({
      questions,
      method,
      warning:
        method === "regex"
          ? `AI extraction was not used${aiErrorMessage ? ` (${aiErrorMessage.slice(0, 200)})` : ""}. Please check every question and answer.`
          : undefined,
    });
  } catch (error) {
    console.error("PDF parse error:", error);
    res.status(500).json({ message: "Failed to parse PDF" });
  }
};

// Fallback parser (no AI). Handles options on separate lines OR inline on one line:
//   1. What is 2 + 2?
//   A) 3  B) 4  C) 5  D) 6
//   Answer: B   (optional)
function extractQuestionsFromText(rawText) {
  // 1) drop header/footer noise lines (Name:, Score:, page markers ...)
  const noiseLine =
    /^\s*(name|date|class|roll\s*no\.?|score|marks|total\s*marks|page\s*\d+(\s*of\s*\d+)?)\s*[:\-_]/i;
  const pageMarker = /^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/i;

  const text = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !noiseLine.test(l) && !pageMarker.test(l))
    .join("\n");

  // 2) split into question blocks at "1." / "2)" at the start of a line
  const blocks = text.split(/\n(?=\d{1,3}[.)]\s)/);

  const labelRe = (L) =>
    new RegExp(`(?:^|\\s)\\(?(?:${L}[.)]|${L.toLowerCase()}\\))\\s*`);
  const answerRe =
    /(?:^|\s)(?:correct\s+answer|answer|ans)\s*[:\-]?\s*\(?([A-Da-d])\)?(?=[\s.,)]|$)/i;
  const clean = (t) =>
    t
      .replace(/\b(score|marks)\s*[:\-]\s*_*\s*(\/\s*\d+)?/gi, "")
      .replace(/\s+/g, " ")
      .trim();

  const questions = [];

  for (let block of blocks) {
    block = block.trim();
    if (!/^\d{1,3}[.)]\s/.test(block)) continue; // preamble / instructions
    block = block.replace(/^\d{1,3}[.)]\s*/, "");

    // answer (everything after "Answer:" is dropped)
    let correctAnswer = "";
    let body = block;
    const am = answerRe.exec(block);
    if (am) {
      correctAnswer = am[1].toUpperCase();
      body = block.slice(0, am.index);
    }

    // find option markers A, B, C, D in order (inline or on separate lines)
    const marks = [];
    let from = 0;
    for (const L of ["A", "B", "C", "D"]) {
      const m = labelRe(L).exec(body.slice(from));
      if (!m) break;
      const start = from + m.index;
      const end = start + m[0].length;
      marks.push({ L, start, end });
      from = end;
    }
    if (marks.length < 2) continue;

    const options = { A: "", B: "", C: "", D: "" };
    marks.forEach((mk, idx) => {
      const next = marks[idx + 1];
      options[mk.L] = clean(body.slice(mk.end, next ? next.start : body.length));
    });

    const question = clean(body.slice(0, marks[0].start));
    if (!question) continue;

    questions.push({ question, options, correctAnswer });
  }

  return questions;
}