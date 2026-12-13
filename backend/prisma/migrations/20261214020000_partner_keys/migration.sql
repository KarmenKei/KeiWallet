-- CreateTable
CREATE TABLE "PartnerKey" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "suffix" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerKey_applicationId_key" ON "PartnerKey"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerKey_digest_key" ON "PartnerKey"("digest");

-- AddForeignKey
ALTER TABLE "PartnerKey" ADD CONSTRAINT "PartnerKey_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "PartnerApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

