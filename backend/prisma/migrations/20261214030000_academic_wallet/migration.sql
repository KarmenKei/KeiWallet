-- CreateEnum
CREATE TYPE "CredentialKind" AS ENUM ('ENROLLMENT', 'DIPLOMA', 'ACHIEVEMENT', 'SCHOLARSHIP', 'INTERNSHIP', 'LANGUAGE');

-- AlterTable
ALTER TABLE "Credential" ADD COLUMN     "detail" TEXT,
ADD COLUMN     "kind" "CredentialKind" NOT NULL DEFAULT 'ENROLLMENT';

-- AlterTable
ALTER TABLE "CredentialShare" ADD COLUMN     "identity" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StudentIdentity" (
    "studentId" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "photo" TEXT,

    CONSTRAINT "StudentIdentity_pkey" PRIMARY KEY ("studentId")
);

-- CreateTable
CREATE TABLE "WalletActivity" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletActivity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WalletActivity_studentId_createdAt_idx" ON "WalletActivity"("studentId", "createdAt");

-- AddForeignKey
ALTER TABLE "StudentIdentity" ADD CONSTRAINT "StudentIdentity_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletActivity" ADD CONSTRAINT "WalletActivity_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "StudentProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Preserve approvals and withdrawals still recorded by the earlier wallet.
INSERT INTO "WalletActivity" ("id", "studentId", "source", "action", "outcome", "createdAt")
SELECT 'approval-' || v."tokenHash", c."studentId", v."verifierName", 'Consent', 'Approved', v."approvedAt"
FROM "VerificationRequest" v JOIN "Credential" c ON c.id=v."credentialId"
WHERE v."approvedAt" IS NOT NULL;

INSERT INTO "WalletActivity" ("id", "studentId", "source", "action", "outcome", "createdAt")
SELECT 'withdrawal-' || v."tokenHash", c."studentId", v."verifierName", 'Consent', 'Withdrawn', v."disconnectedAt"
FROM "VerificationRequest" v JOIN "Credential" c ON c.id=v."credentialId"
WHERE v."disconnectedAt" IS NOT NULL;
