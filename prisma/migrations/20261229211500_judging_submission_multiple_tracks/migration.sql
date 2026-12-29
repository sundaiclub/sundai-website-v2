-- DropIndex
DROP INDEX "JudgingSubmission_eventId_projectId_key";

-- CreateIndex
CREATE INDEX "JudgingSubmission_eventId_projectId_idx" ON "JudgingSubmission"("eventId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "JudgingSubmission_eventId_projectId_trackId_key" ON "JudgingSubmission"("eventId", "projectId", "trackId");
