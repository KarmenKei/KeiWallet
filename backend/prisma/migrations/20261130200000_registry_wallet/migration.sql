ALTER TABLE "StudentProfile" ADD COLUMN "walletPublicKey" TEXT, ADD COLUMN "walletRecoveryAt" TIMESTAMP(3), ADD COLUMN "retiredWalletKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Credential"
  ADD COLUMN "holderPublicKey" TEXT,
  ADD COLUMN "chainRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "anchorTx" TEXT,
  ADD COLUMN "anchorBlock" INTEGER,
  ADD COLUMN "revokeRequestedAt" TIMESTAMP(3),
  ADD COLUMN "revocationTx" TEXT,
  ADD COLUMN "revocationBlock" INTEGER;

CREATE TABLE "VerificationRequest" (
  "tokenHash" TEXT NOT NULL PRIMARY KEY,
  "viewerHash" TEXT NOT NULL,
  "verifierName" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "approvedAt" TIMESTAMP(3),
  "credentialId" TEXT,
  CONSTRAINT "VerificationRequest_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "VerificationRequest_viewerHash_key" ON "VerificationRequest"("viewerHash");
CREATE INDEX "VerificationRequest_expiresAt_idx" ON "VerificationRequest"("expiresAt");
