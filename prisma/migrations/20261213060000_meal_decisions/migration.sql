CREATE TABLE "MealDecision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mealId" TEXT NOT NULL REFERENCES "Meal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL
);

CREATE INDEX "MealDecision_mealId_createdAt_idx" ON "MealDecision"("mealId", "createdAt");
