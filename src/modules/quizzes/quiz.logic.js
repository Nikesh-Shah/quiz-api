const crypto = require("crypto");

const TYPES = ["mcq", "multi", "tf", "fill", "poll", "open"];
const GRADED = ["mcq", "multi", "tf", "fill"];

const str = (v, max) => String(v ?? "").trim().slice(0, max);
/** Only web links and inline images; anything else (javascript:, file:...) is dropped. */
const imageUrl = (v) => {
  const s = str(v, 1000);
  return /^https?:\/\//i.test(s) || /^data:image\/(png|jpe?g|gif|webp);/i.test(s) ? s : "";
};

function cleanQuestion(q) {
  const type = TYPES.includes(q?.type) ? q.type : "mcq";
  const out = {
    id: str(q?.id, 64) || crypto.randomUUID(),
    type,
    text: str(q?.text, 500),
    image: imageUrl(q?.image),
    time: Math.min(300, Math.max(5, Number(q?.time) || 30)),
    points: 1,
    options: [],
    answers: [],
  };
  if (type === "tf") {
    const trueCorrect = q?.options?.[0]?.correct !== false && q?.options?.[1]?.correct !== true;
    out.options = [
      { text: "True", correct: trueCorrect },
      { text: "False", correct: !trueCorrect },
    ];
  } else if (["mcq", "multi", "poll"].includes(type)) {
    out.options = (Array.isArray(q?.options) ? q.options : [])
      .slice(0, 6)
      .map((o) => ({ text: str(o?.text, 200), correct: type !== "poll" && !!o?.correct }));
  } else if (type === "fill") {
    out.answers = (Array.isArray(q?.answers) ? q.answers : []).map((a) => str(a, 200)).filter(Boolean).slice(0, 10);
  }
  return out;
}

function cleanQuiz(body) {
  const seen = new Set();
  const questions = (Array.isArray(body?.questions) ? body.questions : []).slice(0, 200).map((raw) => {
    const q = cleanQuestion(raw);
    if (seen.has(q.id)) q.id = crypto.randomUUID(); // ids must be unique within a quiz
    seen.add(q.id);
    return q;
  });
  return {
    title: str(body?.title, 120) || "Untitled quiz",
    description: str(body?.description, 1000),
    subject: str(body?.subject, 50) || "Other",
    grade: str(body?.grade, 30),
    cover: imageUrl(body?.cover),
    isPublic: false,
    questions,
  };
}

/** Problems that stop a quiz from being played. */
function quizProblems(quiz) {
  const problems = [];
  if (!quiz.questions.length) problems.push("Add at least one question");
  quiz.questions.forEach((q, i) => {
    const n = `Question ${i + 1}`;
    if (!q.text) problems.push(`${n}: write the question`);
    if (["mcq", "multi", "poll"].includes(q.type)) {
      if (q.options.filter((o) => o.text).length < 2) problems.push(`${n}: needs at least 2 options`);
      if (q.type !== "poll" && !q.options.some((o) => o.correct && o.text)) problems.push(`${n}: mark a correct answer`);
    }
    if (q.type === "fill" && !q.answers.length) problems.push(`${n}: add an accepted answer`);
  });
  return problems;
}

const normalize = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** true / false for graded types, null for polls and open answers. */
function grade(q, response) {
  if (!GRADED.includes(q.type)) return null;
  if (response === null || response === undefined) return false;
  if (q.type === "mcq" || q.type === "tf") return q.options[response]?.correct === true;
  if (q.type === "multi") {
    const picked = new Set(Array.isArray(response) ? response : []);
    const correct = q.options.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0);
    return picked.size === correct.length && correct.every((i) => picked.has(i));
  }
  if (q.type === "fill") return q.answers.some((a) => normalize(a) === normalize(response));
  return false;
}

/** The question as players may see it: no answers. */
function publicQuestion(q) {
  return {
    id: q.id,
    type: q.type,
    text: q.text,
    image: q.image,
    time: q.time,
    points: q.points,
    options: q.options.map((o) => ({ text: o.text })),
    multiCount: q.type === "multi" ? q.options.filter((o) => o.correct).length : undefined,
  };
}

function correctAnswer(q) {
  if (q.type === "fill") return { answers: q.answers };
  if (GRADED.includes(q.type)) return { indices: q.options.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0) };
  return null;
}

module.exports = { TYPES, GRADED, cleanQuiz, quizProblems, grade, publicQuestion, correctAnswer };
