ALTER TABLE "StaffJob" ADD COLUMN "batchHistory" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Credential" ADD COLUMN "batchJobId" TEXT, ADD COLUMN "merkleProof" JSONB,
    ADD CONSTRAINT "Credential_batchJobId_fkey" FOREIGN KEY ("batchJobId") REFERENCES "StaffJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "Credential_proof_pair" CHECK (("batchJobId" IS NULL) = ("merkleProof" IS NULL) AND ("batchJobId" IS NULL OR "chainRequired"));
CREATE INDEX "Credential_batchJobId_idx" ON "Credential"("batchJobId");
