const crypto = require("crypto");
const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const { hashPassword, verifyPassword } = require("../../utils/password");

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

async function issueToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await prisma.session.create({ data: { token, userId } });
  return token;
}

async function userFromToken(token) {
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { token }, include: { user: true } });
  return session?.user || null;
}

async function register({ name, email, password }) {
  name = String(name || "").trim().slice(0, 60);
  email = String(email || "").trim().toLowerCase();
  password = String(password || "");
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Enter your name and a valid email");
  if (password.length < 6) throw new HttpError(400, "Password must be at least 6 characters");
  if (await prisma.user.findUnique({ where: { email } })) throw new HttpError(409, "That email is already registered");

  const user = await prisma.user.create({ data: { name, email, password: hashPassword(password) } });
  return { token: await issueToken(user.id), user: publicUser(user) };
}

async function login({ email, password }) {
  email = String(email || "").trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !verifyPassword(String(password || ""), user.password)) {
    throw new HttpError(401, "Wrong email or password");
  }
  return { token: await issueToken(user.id), user: publicUser(user) };
}

async function logout(token) {
  await prisma.session.deleteMany({ where: { token } });
}

module.exports = { publicUser, userFromToken, register, login, logout };
