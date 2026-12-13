CREATE TABLE "MealDraft" (
  "draftId" TEXT PRIMARY KEY,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "version" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "MealDraft_expiresAt_idx" ON "MealDraft"("expiresAt");
CREATE INDEX "MealDraft_ownerId_idx" ON "MealDraft"("ownerId");
