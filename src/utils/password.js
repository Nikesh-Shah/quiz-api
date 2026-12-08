const crypto = require("crypto");

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const test = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, "hex"));
}

/** Password rules for new accounts. Keep in step with quiz-web/lib/password.ts. */
const PASSWORD_RULES = [
  { label: "at least 8 characters", test: (p) => p.length >= 8 },
  { label: "an uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { label: "a lowercase letter", test: (p) => /[a-z]/.test(p) },
  { label: "a number", test: (p) => /[0-9]/.test(p) },
  { label: "a special character", test: (p) => /[^A-Za-z0-9\s]/.test(p) },
];
const PASSWORD_MAX = 128;

/** What a new password is missing, e.g. ["an uppercase letter", "a number"]; empty when it is fine. */
function passwordProblems(password) {
  const p = String(password || "");
  const missing = PASSWORD_RULES.filter((r) => !r.test(p)).map((r) => r.label);
  if (p.length > PASSWORD_MAX) missing.push(`at most ${PASSWORD_MAX} characters`);
  return missing;
}

module.exports = { hashPassword, verifyPassword, passwordProblems };
