const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const { cleanQuiz } = require("./quiz.logic");
const { isSuperAdmin, canManage } = require("../../utils/permissions");

const withQuestions = { questions: { orderBy: { position: "asc" } } };

function toQuestion(q) {
  return {
    id: q.id,
    type: q.type,
    text: q.text,
    image: q.image,
    time: q.time,
    points: q.points,
    options: q.options,
    answers: q.answers,
  };
}

function toQuiz(row) {
  return {
    id: row.id,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    title: row.title,
    description: row.description,
    subject: row.subject,
    grade: row.grade,
    cover: row.cover,
    isPublic: row.isPublic,
    plays: row.plays,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    questions: row.questions.map(toQuestion),
  };
}

function toSummary(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    subject: row.subject,
    grade: row.grade,
    cover: row.cover,
    isPublic: row.isPublic,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    questionCount: row._count.questions,
    plays: row.plays,
    updatedAt: row.updatedAt.getTime(),
  };
}

const countQuestions = { _count: { select: { questions: true } } };

const questionRows = (questions) =>
  questions.map((q, position) => ({ ...q, position }));

async function listMine(user) {
  const rows = await prisma.quiz.findMany({
    where: { ownerId: user.id },
    orderBy: { updatedAt: "desc" },
    include: countQuestions,
  });
  return rows.map(toSummary);
}

async function listLibrary({ q = "", subject = "" }) {
  const search = String(q).trim();
  const rows = await prisma.quiz.findMany({
    where: {
      isPublic: true,
      ...(subject ? { subject: String(subject) } : {}),
      ...(search
        ? {
            OR: ["title", "description", "subject"].map((field) => ({
              [field]: { contains: search, mode: "insensitive" },
            })),
          }
        : {}),
    },
    orderBy: { plays: "desc" },
    include: countQuestions,
  });
  return rows.map(toSummary);
}

/** A quiz the user may view: public, or their own. */
async function findVisible(id, user) {
  const row = await prisma.quiz.findUnique({ where: { id }, include: withQuestions }).catch(() => null);
  if (!row || (!row.isPublic && !canManage(user, row.ownerId))) throw new HttpError(404, "Quiz not found");
  return toQuiz(row);
}

/** Throws unless the user owns the quiz (super admins may manage any quiz). */
async function assertOwned(id, user) {
  const where = isSuperAdmin(user) ? { id } : { id, ownerId: user.id };
  const row = await prisma.quiz.findFirst({ where, select: { id: true } }).catch(() => null);
  if (!row) throw new HttpError(404, "Quiz not found");
}

async function create(user, body, { ownerId = user?.id, ownerName = user?.name } = {}) {
  const { questions, ...fields } = cleanQuiz(body);
  const row = await prisma.quiz.create({
    data: { ...fields, ownerId, ownerName, questions: { create: questionRows(questions) } },
    include: withQuestions,
  });
  return toQuiz(row);
}

async function update(id, user, body) {
  await assertOwned(id, user);
  const { questions, ...fields } = cleanQuiz(body);
  const [, , row] = await prisma.$transaction([
    prisma.question.deleteMany({ where: { quizId: id } }),
    prisma.question.createMany({ data: questionRows(questions).map((q) => ({ ...q, quizId: id })) }),
    prisma.quiz.update({ where: { id }, data: fields, include: withQuestions }),
  ]);
  return toQuiz(row);
}

async function remove(id, user) {
  await assertOwned(id, user);
  await prisma.quiz.delete({ where: { id } });
}

async function duplicate(id, user) {
  const src = await findVisible(id, user);
  return create(user, {
    ...src,
    title: src.ownerId === user.id ? `${src.title} (copy)` : src.title,
    isPublic: true,
  });
}

async function countPlay(id) {
  await prisma.quiz.update({ where: { id }, data: { plays: { increment: 1 } } });
}

module.exports = { listMine, listLibrary, findVisible, create, update, remove, duplicate, countPlay };
