-- CreateTable: teachers a quiz is shared with
CREATE TABLE "quiz_collaborators" (
    "quiz_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_collaborators_pkey" PRIMARY KEY ("quiz_id","user_id")
);

-- CreateIndex
CREATE INDEX "quiz_collaborators_user_id_idx" ON "quiz_collaborators"("user_id");

-- AddForeignKey
ALTER TABLE "quiz_collaborators" ADD CONSTRAINT "quiz_collaborators_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_collaborators" ADD CONSTRAINT "quiz_collaborators_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
