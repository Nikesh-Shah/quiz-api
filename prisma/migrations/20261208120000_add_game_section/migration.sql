-- AlterTable: which class or section played the game
ALTER TABLE "games" ADD COLUMN "section" TEXT NOT NULL DEFAULT '';

-- CreateIndex: list the games played from one quiz
CREATE INDEX "games_quiz_id_idx" ON "games"("quiz_id");
