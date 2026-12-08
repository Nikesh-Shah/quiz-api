/** Creates the super admin from ADMIN_* values in .env. Safe to run again. */
const { prisma } = require("../src/config/db");
const { hashPassword, verifyPassword, passwordProblems } = require("../src/utils/password");

async function main() {
  const name = (process.env.ADMIN_NAME || "Super Admin").trim();
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";

  if (!email || !password) throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD in .env first");
  const missing = passwordProblems(password);
  if (missing.length) throw new Error(`ADMIN_PASSWORD needs ${missing.join(", ")}`);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.role === "SUPER_ADMIN") {
    console.log(`${email} is already the super admin`);
    return;
  }
  if (existing) {
    // Someone may have signed up with this email first. Only promote the account if it
    // already uses ADMIN_PASSWORD, which proves it is yours.
    let same = false;
    try {
      same = verifyPassword(password, existing.password);
    } catch {}
    if (!same) {
      throw new Error(
        `${email} already has an account with a different password. Not promoting it: if it isn't yours, someone registered it first. Use another ADMIN_EMAIL, or sign in to it and set its password to ADMIN_PASSWORD.`,
      );
    }
    await prisma.user.update({ where: { email }, data: { role: "SUPER_ADMIN" } });
    console.log(`Existing account ${email} is now SUPER_ADMIN (password unchanged)`);
  } else {
    await prisma.user.create({ data: { name, email, password: hashPassword(password), role: "SUPER_ADMIN" } });
    console.log(`Created super admin ${email}`);
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
