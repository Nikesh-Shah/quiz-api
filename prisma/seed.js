/** Creates the super admin from ADMIN_* values in .env. Safe to run again. */
const { prisma } = require("../src/config/db");
const { hashPassword } = require("../src/utils/password");

async function main() {
  const name = (process.env.ADMIN_NAME || "Super Admin").trim();
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";

  if (!email || password.length < 8) {
    throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) in .env first");
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // keep their password, just make sure they are the super admin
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
