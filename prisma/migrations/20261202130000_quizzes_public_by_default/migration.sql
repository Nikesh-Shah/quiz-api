-- AlterTable
ALTER TABLE "quizzes" ALTER COLUMN "is_public" SET DEFAULT true;

-- Make every existing quiz public
UPDATE "quizzes" SET "is_public" = true;
