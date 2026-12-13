ALTER TABLE "StudentAccessCode" ALTER COLUMN "createdById" DROP NOT NULL;
CREATE TABLE "RosterAudit" (
  "id" TEXT PRIMARY KEY, "institutionId" TEXT NOT NULL, "studentNumber" TEXT NOT NULL,
  "actor" TEXT NOT NULL, "reason" TEXT NOT NULL, "changes" JSONB NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RosterAudit_institutionId_studentNumber_at_idx" ON "RosterAudit" ("institutionId","studentNumber","at");
