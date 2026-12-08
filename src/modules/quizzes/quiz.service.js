const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const { cleanQuiz } = require("./quiz.logic");
const { isSuperAdmin } = require("../../utils/permissions");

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

function toSummary(row, user) {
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
    shared: !!user && row.ownerId !== user.id,
    plays: row.plays,
    updatedAt: row.updatedAt.getTime(),
  };
}

const countQuestions = { _count: { select: { questions: true } } };

const questionRows = (questions) =>
  questions.map((q, position) => ({ ...q, position }));

/** The user's own quizzes plus those other teachers shared with them. */
async function listMine(user) {
  const rows = await prisma.quiz.findMany({
    where: { OR: [{ ownerId: user.id }, { collaborators: { some: { userId: user.id } } }] },
    orderBy: { updatedAt: "desc" },
    include: countQuestions,
  });
  return rows.map((r) => toSummary(r, user));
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
  return rows.map((r) => toSummary(r));
}

/** Quizzes the user may open and edit: their own, ones shared with them (super admins: any). */
const editableWhere = (id, user) =>
  isSuperAdmin(user) ? { id } : { id, OR: [{ ownerId: user.id }, { collaborators: { some: { userId: user.id } } }] };

/** A quiz the user may view: their own or one shared with them. Players join games by code instead. */
async function findVisible(id, user) {
  if (!user) throw new HttpError(404, "Quiz not found");
  const row = await prisma.quiz.findFirst({ where: editableWhere(id, user), include: withQuestions }).catch(() => null);
  if (!row) throw new HttpError(404, "Quiz not found");
  return toQuiz(row);
}

/** Throws unless the user owns the quiz (super admins may manage any quiz). */
async function assertOwned(id, user) {
  const where = isSuperAdmin(user) ? { id } : { id, ownerId: user.id };
  const row = await prisma.quiz.findFirst({ where, select: { id: true } }).catch(() => null);
  if (!row) throw new HttpError(404, "Quiz not found");
}

/** Throws unless the user owns the quiz or it was shared with them. */
async function assertEditable(id, user) {
  const row = await prisma.quiz.findFirst({ where: editableWhere(id, user), select: { id: true } }).catch(() => null);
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
  await assertEditable(id, user);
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
  const row = await prisma.quiz.delete({ where: { id }, select: { title: true } });
  return row;
}

async function duplicate(id, user) {
  const src = await findVisible(id, user);
  return create(user, {
    ...src,
    title: `${src.title} (copy)`,
  });
}

async function countPlay(id) {
  await prisma.quiz.update({ where: { id }, data: { plays: { increment: 1 } } });
}

// ---------- sharing with other teachers ----------

const toCollaborator = (c) => ({ id: c.user.id, name: c.user.name, email: c.user.email, addedAt: c.createdAt.getTime() });

async function listCollaborators(id, user) {
  await assertEditable(id, user);
  const rows = await prisma.quizCollaborator.findMany({
    where: { quizId: id },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  return rows.map(toCollaborator);
}

/** Owner only: share the quiz with another teacher by their account email. */
async function addCollaborator(id, user, email) {
  await assertOwned(id, user);
  const clean = String(email || "").trim().toLowerCase().slice(0, 254);
  if (!clean) throw new HttpError(400, "Enter the teacher's email");
  const target = await prisma.user.findUnique({ where: { email: clean }, select: { id: true } });
  if (!target) throw new HttpError(404, "No teacher has an account with that email");
  const quiz = await prisma.quiz.findUnique({ where: { id }, select: { ownerId: true } });
  if (target.id === quiz.ownerId) throw new HttpError(400, "That's the quiz owner");
  await prisma.quizCollaborator.upsert({
    where: { quizId_userId: { quizId: id, userId: target.id } },
    create: { quizId: id, userId: target.id },
    update: {},
  });
  return listCollaborators(id, user);
}

/** The owner removes someone, or a collaborator removes themselves. */
async function removeCollaborator(id, user, userId) {
  if (userId === user.id) await assertEditable(id, user);
  else await assertOwned(id, user);
  await prisma.quizCollaborator.deleteMany({ where: { quizId: id, userId } }).catch(() => {});
}

module.exports = {
  listMine,
  listLibrary,
  findVisible,
  create,
  update,
  remove,
  duplicate,
  countPlay,
  listCollaborators,
  addCollaborator,
  removeCollaborator,
};
