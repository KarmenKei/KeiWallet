ALTER TABLE "Institution"
  ADD COLUMN "countryCode" TEXT,
  ADD COLUMN "issuerPublicKey" TEXT;

CREATE UNIQUE INDEX "Institution_issuerPublicKey_key" ON "Institution"("issuerPublicKey");
