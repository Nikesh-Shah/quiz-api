-- AlterTable
ALTER TABLE "players" ADD COLUMN     "alerts" JSONB NOT NULL DEFAULT '[]';
