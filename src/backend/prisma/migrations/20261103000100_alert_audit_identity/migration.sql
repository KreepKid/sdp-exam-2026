-- Capture the researcher who acknowledged and resolved an alert. Only the register name from
-- the ARL API is stored; the supplied researcher code is never persisted.
ALTER TABLE "Alert" ADD COLUMN "acknowledgedBy" VARCHAR(128);
ALTER TABLE "Alert" ADD COLUMN "resolvedBy" VARCHAR(128);
