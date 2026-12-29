import React, { useState } from "react";
import axios from "axios";
import { toast } from "react-toastify";
import { Link } from "react-router-dom";
import { useSelector } from "react-redux";
import { TEST_API_END_POINT } from "../../utils/constants";

const emptyQuestion = () => ({
  question: "",
  options: { A: "", B: "", C: "", D: "" },
  correctAnswer: "",
  explanation: "",
  image: null,
});

function CreateTest() {
  const { user } = useSelector((state) => state.auth);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [duration, setDuration] = useState(30);
  const [questions, setQuestions] = useState([emptyQuestion()]);

  // ---------- PDF question tools ----------
  // mode "extract"  -> PDF already contains written questions (/parse-pdf)
  // mode "generate" -> PDF is study material, AI writes new questions (/generate-from-pdf, RAG)
  const [pdfMode, setPdfMode] = useState("generate");
  const [pdfFile, setPdfFile] = useState(null);
  const [fileInputKey, setFileInputKey] = useState(0); // used to clear the file input
  const [parsingPdf, setParsingPdf] = useState(false);
  const [numQuestions, setNumQuestions] = useState(10);
  const [difficulty, setDifficulty] = useState("medium");
  const [topic, setTopic] = useState("");

  const handlePdf = async () => {
    if (!pdfFile) {
      toast.error("Choose a PDF file first");
      return;
    }

    try {
      setParsingPdf(true);
      const pdfFormData = new FormData();
      pdfFormData.append("pdf", pdfFile);

      let endpoint = `${TEST_API_END_POINT}/parse-pdf`;
      if (pdfMode === "generate") {
        endpoint = `${TEST_API_END_POINT}/generate-from-pdf`;
        pdfFormData.append("numQuestions", numQuestions);
        pdfFormData.append("difficulty", difficulty);
        if (topic.trim()) pdfFormData.append("topic", topic.trim());
      }

      const res = await axios.post(endpoint, pdfFormData, {
        withCredentials: true,
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 180000, // AI generation can take a while
      });

      const extracted = res.data.questions.map((q) => ({
        question: q.question,
        options: q.options,
        correctAnswer: q.correctAnswer,
        explanation: "",
        image: null,
      }));

      // If the form still has only the default empty question, replace it;
      // otherwise append the new ones to whatever is already there.
      setQuestions((prev) => {
        const isDefaultEmpty =
          prev.length === 1 &&
          !prev[0].question &&
          !prev[0].options.A &&
          !prev[0].options.B &&
          !prev[0].options.C &&
          !prev[0].options.D;
        return isDefaultEmpty ? extracted : [...prev, ...extracted];
      });

      toast.success(
        `${pdfMode === "generate" ? "Generated" : "Extracted"} ${extracted.length} question(s) — review before saving`
      );
      if (res.data.warning) {
        toast.warn(res.data.warning, { autoClose: 10000 });
      }
      setPdfFile(null);
      setFileInputKey((k) => k + 1); // visually clears the file input
    } catch (err) {
      console.error(err);
      if (err.code === "ERR_NETWORK") {
        toast.error("Cannot reach the server. Is the backend running?");
      } else {
        toast.error(err.response?.data?.message || "Failed to process PDF");
      }
    } finally {
      setParsingPdf(false);
    }
  };

  // ---------- Form handlers (immutable updates) ----------
  const handleQuestionChange = (index, field, value) => {
    setQuestions((prev) =>
      prev.map((q, i) => (i === index ? { ...q, [field]: value } : q))
    );
  };

  const handleOptionChange = (qIndex, optionKey, value) => {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex ? { ...q, options: { ...q.options, [optionKey]: value } } : q
      )
    );
  };

  const handleImageChange = (qIndex, file) => {
    handleQuestionChange(qIndex, "image", file || null);
  };

  const addQuestion = () => {
    setQuestions((prev) => [...prev, emptyQuestion()]);
  };

  const removeQuestion = (index) => {
    setQuestions((prev) =>
      prev.length === 1 ? [emptyQuestion()] : prev.filter((_, i) => i !== index)
    );
  };

  // ---------- Submit ----------
  const submitTest = async (e) => {
    e.preventDefault();

    if (!user?._id) {
      toast.error("You must be logged in as a teacher to create a test");
      return;
    }

    const durationNum = Number(duration);
    if (!Number.isFinite(durationNum) || durationNum <= 0) {
      toast.error("Please enter a valid duration (in minutes)");
      return;
    }

    // every question needs text and a correct answer
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.question.trim()) {
        toast.error(`Question ${i + 1} is empty`);
        return;
      }
      if (!q.correctAnswer) {
        toast.error(`Select the correct answer for question ${i + 1}`);
        return;
      }
    }

    try {
      const formData = new FormData();
      formData.append("title", title);
      formData.append("description", description);
      formData.append("teacher", user._id);
      formData.append("duration", durationNum);
      formData.append(
        "questions",
        JSON.stringify(
          questions.map(({ question, options, correctAnswer, explanation = "" }) => ({
            question,
            options,
            correctAnswer,
            explanation,
          }))
        )
      );

      // Append images separately, and remember which question each belongs to
      const imageIndexes = [];
      questions.forEach((q, i) => {
        if (q.image) {
          formData.append("images", q.image);
          imageIndexes.push(i);
        }
      });
      formData.append("imageIndexes", JSON.stringify(imageIndexes));

      await axios.post(TEST_API_END_POINT, formData, {
        withCredentials: true,
        headers: { "Content-Type": "multipart/form-data" },
      });

      toast.success("Test created successfully!");
      setTitle("");
      setDescription("");
      setDuration(30);
      setQuestions([emptyQuestion()]);
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.message || "Error creating test");
    }
  };

  const inputCls =
    "border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-black dark:text-white p-2 rounded";

  return (
    <div className="p-4 max-w-3xl mx-auto mt-15 bg-white dark:bg-black text-black dark:text-white transition-colors duration-300">
      {/* Nav buttons */}
      <div className="flex gap-2 mb-4">
        <Link
          to="/teacher/tests"
          className="bg-blue-600 dark:bg-blue-700 text-white px-4 py-2 rounded hover:bg-blue-500 dark:hover:bg-blue-600"
        >
          View All Tests
        </Link>
        <Link
          to="/teacher/create-test"
          className="bg-green-600 dark:bg-green-700 text-white px-4 py-2 rounded hover:bg-green-500 dark:hover:bg-green-600"
        >
          Create New Test
        </Link>
      </div>

      <h2 className="text-xl font-bold mb-4">Create Test</h2>

      {/* PDF question tools */}
      <div className="border-2 border-dashed border-blue-300 dark:border-blue-800 rounded p-4 mb-6 bg-blue-50 dark:bg-blue-950/40">
        <h3 className="font-semibold mb-3">📄 Add Questions from PDF</h3>

        {/* Mode toggle */}
        <div className="flex gap-4 mb-3 text-sm">
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="radio"
              name="pdfMode"
              checked={pdfMode === "generate"}
              onChange={() => setPdfMode("generate")}
            />
            AI generate from notes / study material
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="radio"
              name="pdfMode"
              checked={pdfMode === "extract"}
              onChange={() => setPdfMode("extract")}
            />
            Extract existing questions
          </label>
        </div>

        {pdfMode === "extract" ? (
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
            PDF must follow this format: <code>1. Question</code> / <code>A) option</code> /{" "}
            <code>B) option</code> / ... / <code>Answer: B</code>
          </p>
        ) : (
          <div className="mb-3">
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
              Upload notes or a chapter. The AI reads it and writes new multiple-choice
              questions from the content.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs mb-1">Number of questions (1–30)</label>
                <input
                  type="number"
                  min="1"
                  max="30"
                  className={`${inputCls} w-full`}
                  value={numQuestions}
                  onChange={(e) => setNumQuestions(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs mb-1">Difficulty</label>
                <select
                  className={`${inputCls} w-full`}
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value)}
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1">Topic (optional)</label>
                <input
                  className={`${inputCls} w-full`}
                  placeholder="e.g. tenses"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            key={fileInputKey}
            type="file"
            accept="application/pdf"
            onChange={(e) => setPdfFile(e.target.files[0] || null)}
            className={`flex-1 ${inputCls}`}
          />
          <button
            type="button"
            onClick={handlePdf}
            disabled={parsingPdf}
            className="bg-blue-600 dark:bg-blue-700 text-white px-4 py-2 rounded hover:bg-blue-500 dark:hover:bg-blue-600 disabled:opacity-60"
          >
            {parsingPdf
              ? pdfMode === "generate"
                ? "Generating..."
                : "Extracting..."
              : pdfMode === "generate"
              ? "Generate Questions"
              : "Extract Questions"}
          </button>
        </div>
      </div>

      <form onSubmit={submitTest}>
        <input
          className={`${inputCls} w-full mb-2`}
          placeholder="Test Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <textarea
          className={`${inputCls} w-full mb-4`}
          placeholder="Description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        ></textarea>

        {/* Duration field */}
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            ⏱ Test Duration (in minutes)
          </label>
          <input
            type="number"
            min="1"
            className={`${inputCls} w-full sm:w-48`}
            placeholder="e.g. 30"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            required
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Students will have this much time to complete the test once they start.
          </p>
        </div>

        {questions.map((q, qIndex) => (
          <div
            key={qIndex}
            className="border border-gray-300 dark:border-gray-700 p-4 mb-4 rounded"
          >
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm font-semibold">Question {qIndex + 1}</span>
              <button
                type="button"
                onClick={() => removeQuestion(qIndex)}
                className="text-sm text-red-600 dark:text-red-400 hover:underline"
              >
                Remove
              </button>
            </div>

            <input
              className={`${inputCls} w-full mb-2`}
              placeholder="Question"
              value={q.question}
              onChange={(e) => handleQuestionChange(qIndex, "question", e.target.value)}
            />

            {["A", "B", "C", "D"].map((opt) => (
              <input
                key={opt}
                className={`${inputCls} w-full mb-2`}
                placeholder={`Option ${opt}`}
                value={q.options[opt]}
                onChange={(e) => handleOptionChange(qIndex, opt, e.target.value)}
              />
            ))}

            <select
              className={`${inputCls} w-full mb-2`}
              value={q.correctAnswer}
              onChange={(e) => handleQuestionChange(qIndex, "correctAnswer", e.target.value)}
            >
              <option value="">Select Correct Answer</option>
              <option value="A">A</option>
              <option value="B">B</option>
              <option value="C">C</option>
              <option value="D">D</option>
            </select>

            {/* Optional custom explanation */}
            <textarea
              className={`${inputCls} w-full mb-2`}
              rows={3}
              placeholder="Custom explanation for students (optional). Put each step on a new line."
              value={q.explanation || ""}
              onChange={(e) => handleQuestionChange(qIndex, "explanation", e.target.value)}
            />

            {/* Optional image upload */}
            <input
              type="file"
              accept="image/*"
              className="mb-2 text-black dark:text-white"
              onChange={(e) => handleImageChange(qIndex, e.target.files[0])}
            />

            {q.image && (
              <p className="text-sm text-green-600 dark:text-green-400">
                Image selected: {q.image.name}
              </p>
            )}
          </div>
        ))}

        <button
          type="button"
          className="bg-yellow-600 dark:bg-yellow-700 text-white p-2 rounded mr-2 hover:bg-amber-500 dark:hover:bg-amber-600"
          onClick={addQuestion}
        >
          Add Question
        </button>
        <button
          type="submit"
          className="bg-green-600 dark:bg-green-700 text-white p-2 rounded hover:bg-green-500 dark:hover:bg-green-600"
        >
          Save Test
        </button>
      </form>
    </div>
  );
}

export default CreateTest;