-- AlterTable
ALTER TABLE "quizzes" ALTER COLUMN "is_public" SET DEFAULT false;

-- Make every existing quiz private: only its creator can view or edit it
UPDATE "quizzes" SET "is_public" = false;
