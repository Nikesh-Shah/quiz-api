const crypto = require("crypto");
const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const { OAuth2Client } = require("google-auth-library");
const { GOOGLE_CLIENT_ID } = require("../../config/env");
const { hashPassword, verifyPassword, passwordProblems } = require("../../utils/password");

const google = new OAuth2Client();

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

/** Sessions are stored as a hash of the token, so a leaked database can't be used to sign in. */
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

async function issueToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await prisma.session.create({ data: { token: hashToken(token), userId } });
  return token;
}

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // log in again after 30 days

async function userFromToken(token) {
  if (!token || typeof token !== "string" || token.length > 128) return null;
  const hashed = hashToken(token);
  let session = await prisma.session.findUnique({ where: { token: hashed }, include: { user: true } });
  if (!session) {
    // sessions made before tokens were hashed: hash them on first use so nobody is signed out
    session = await prisma.session.findUnique({ where: { token }, include: { user: true } });
    if (!session) return null;
    await prisma.session.update({ where: { token }, data: { token: hashed } }).catch(() => {});
  }
  if (Date.now() - session.createdAt.getTime() > SESSION_MAX_AGE_MS) {
    await prisma.session.deleteMany({ where: { token: { in: [hashed, token] } } }).catch(() => {});
    return null;
  }
  return session.user;
}

const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

/** verifyPassword, but a malformed stored hash counts as a wrong password instead of a 500. */
function safeVerify(password, stored) {
  try {
    return verifyPassword(password, stored);
  } catch {
    return false;
  }
}

async function register({ name, email, password }) {
  name = String(name || "").trim().slice(0, 60);
  email = String(email || "").trim().toLowerCase();
  password = String(password || "");
  if (!name || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Enter your name and a valid email");
  const missing = passwordProblems(password);
  if (missing.length) {
    const list = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}` : missing[0];
    throw new HttpError(400, `Password needs ${list}`, { passwordMissing: missing });
  }
  if (await prisma.user.findUnique({ where: { email } })) throw new HttpError(409, "That email is already registered");

  const user = await prisma.user.create({ data: { name, email, password: hashPassword(password) } });
  return { token: await issueToken(user.id), user: publicUser(user) };
}

async function login({ email, password }) {
  email = String(email || "").trim().toLowerCase().slice(0, 254);
  password = String(password || "").slice(0, 256);
  const user = await prisma.user.findUnique({ where: { email } });
  // check a dummy hash when the email is unknown, so the reply takes as long either way
  // and response time doesn't reveal which emails have accounts
  const ok = safeVerify(password, user?.password ?? DUMMY_HASH);
  if (!user || !ok) {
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
  if (!token) return;
  await prisma.session.deleteMany({ where: { token: { in: [hashToken(token), token] } } });
}

module.exports = { publicUser, userFromToken, register, login, loginWithGoogle, logout };
