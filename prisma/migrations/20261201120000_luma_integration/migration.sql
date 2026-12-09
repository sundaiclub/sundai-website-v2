-- AlterEnum
ALTER TYPE "EventRegistrationSource" ADD VALUE 'LUMA';

-- CreateTable
CREATE TABLE "LumaEvent" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "lumaEventId" TEXT NOT NULL,
    "url" TEXT,
    "payloadHash" TEXT,
    "requireApproval" BOOLEAN,
    "coverSourceUrl" TEXT,
    "coverUrl" TEXT,
    "syncedAt" TIMESTAMP(3),
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LumaEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LumaGuest" (
    "id" TEXT NOT NULL,
    "lumaEventId" TEXT NOT NULL,
    "lumaGuestId" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "approvalStatus" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LumaGuest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LumaWebhookDelivery" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "lumaEventId" TEXT,
    "outcome" TEXT,
    "error" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "LumaWebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LumaEvent_eventId_key" ON "LumaEvent"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "LumaEvent_lumaEventId_key" ON "LumaEvent"("lumaEventId");

-- CreateIndex
CREATE UNIQUE INDEX "LumaGuest_lumaGuestId_key" ON "LumaGuest"("lumaGuestId");

-- CreateIndex
CREATE UNIQUE INDEX "LumaGuest_registrationId_key" ON "LumaGuest"("registrationId");

-- CreateIndex
CREATE INDEX "LumaGuest_lumaEventId_idx" ON "LumaGuest"("lumaEventId");

-- CreateIndex
CREATE INDEX "LumaWebhookDelivery_lumaEventId_receivedAt_idx" ON "LumaWebhookDelivery"("lumaEventId", "receivedAt");

-- AddForeignKey
ALTER TABLE "LumaEvent" ADD CONSTRAINT "LumaEvent_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LumaGuest" ADD CONSTRAINT "LumaGuest_lumaEventId_fkey" FOREIGN KEY ("lumaEventId") REFERENCES "LumaEvent"("lumaEventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LumaGuest" ADD CONSTRAINT "LumaGuest_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

