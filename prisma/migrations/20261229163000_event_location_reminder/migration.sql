ALTER TABLE "Event"
ADD COLUMN "sendLocationReminder" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "locationReminderSentAt" TIMESTAMP(3);

CREATE INDEX "Event_location_reminder_due_idx"
ON "Event"("status", "sendLocationReminder", "locationReminderSentAt", "startTime");
