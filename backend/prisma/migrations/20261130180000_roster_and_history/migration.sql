CREATE TYPE "EnrollmentStatus" AS ENUM ('ENROLLED', 'INACTIVE');

ALTER TABLE "StudentProfile"
  ADD COLUMN "enrollmentStatus" "EnrollmentStatus" NOT NULL DEFAULT 'ENROLLED';

ALTER TABLE "Credential"
  ADD COLUMN "issuedById" TEXT,
  ADD COLUMN "issuedByName" TEXT,
  ADD COLUMN "revokedById" TEXT,
  ADD COLUMN "revokedByName" TEXT;

ALTER TABLE "Credential"
  ADD CONSTRAINT "Credential_issuedById_fkey"
    FOREIGN KEY ("issuedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Credential_revokedById_fkey"
    FOREIGN KEY ("revokedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
