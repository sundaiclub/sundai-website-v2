-- CreateTable
CREATE TABLE "EmailPreferenceLink" (
    "id" TEXT NOT NULL,
    "hackerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailPreferenceLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailPreferenceLink_hackerId_key" ON "EmailPreferenceLink"("hackerId");

-- AddForeignKey
ALTER TABLE "EmailPreferenceLink" ADD CONSTRAINT "EmailPreferenceLink_hackerId_fkey" FOREIGN KEY ("hackerId") REFERENCES "Hacker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
