const crypto = require("crypto");
const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const { OAuth2Client } = require("google-auth-library");
const { GOOGLE_CLIENT_ID } = require("../../config/env");
const { hashPassword, verifyPassword } = require("../../utils/password");

const google = new OAuth2Client();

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

/** Sign in (or sign up) with a Google ID token from the "Sign in with Google" button. */
async function loginWithGoogle({ credential }) {
  if (!GOOGLE_CLIENT_ID) throw new HttpError(400, "Google sign-in isn't set up on the server");
  let payload;
  try {
    const ticket = await google.verifyIdToken({ idToken: String(credential || ""), audience: GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    throw new HttpError(401, "Google sign-in failed. Please try again.");
  }
  if (!payload?.email || !payload.email_verified) throw new HttpError(401, "Your Google email isn't verified");

  const email = payload.email.toLowerCase();
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    const name = String(payload.name || email.split("@")[0]).slice(0, 60);
    // Google users get an unusable random password; they can only sign in with Google.
    user = await prisma.user.create({
      data: { name, email, password: hashPassword(crypto.randomBytes(32).toString("hex")) },
    });
  }
  return { token: await issueToken(user.id), user: publicUser(user) };
}

async function logout(token) {
  await prisma.session.deleteMany({ where: { token } });
}

module.exports = { publicUser, userFromToken, register, login, loginWithGoogle, logout };
