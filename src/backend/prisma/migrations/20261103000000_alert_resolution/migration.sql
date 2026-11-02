-- Alert resolution lifecycle: operator closure is stored alongside service acknowledgments
-- so raised/acknowledged/resolved survives a backend restart.
ALTER TABLE "Alert" ADD COLUMN "resolvedAt" TIMESTAMPTZ(3);
ALTER TABLE "Alert" ADD COLUMN "resolution" TEXT;

CREATE INDEX "Alert_resolvedAt_idx" ON "Alert"("resolvedAt");
