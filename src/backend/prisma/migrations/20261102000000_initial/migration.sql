-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Service" AS ENUM ('rta', 'mhe', 'owt');
CREATE TYPE "MessageKind" AS ENUM ('telemetry', 'state', 'events');
CREATE TYPE "AlertSeverity" AS ENUM ('info', 'warning', 'critical');
CREATE TYPE "AlertState" AS ENUM ('raised', 'cleared');

-- CreateTable
CREATE TABLE "TelemetryRecord" (
    "id" VARCHAR(64) NOT NULL,
    "service" "Service" NOT NULL,
    "entityId" VARCHAR(128) NOT NULL,
    "kind" "MessageKind" NOT NULL,
    "stream" VARCHAR(128) NOT NULL,
    "topic" VARCHAR(512) NOT NULL,
    "observedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sequence" BIGINT,
    "scanId" VARCHAR(128),
    "payload" JSONB NOT NULL,
    CONSTRAINT "TelemetryRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Alert" (
    "service" "Service" NOT NULL,
    "externalId" VARCHAR(128) NOT NULL,
    "entityId" VARCHAR(128) NOT NULL,
    "type" VARCHAR(128) NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "state" "AlertState" NOT NULL,
    "message" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "observedAt" TIMESTAMPTZ(3) NOT NULL,
    "lastEventId" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "acknowledgedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Alert_pkey" PRIMARY KEY ("service","externalId")
);

CREATE TABLE "Command" (
    "id" UUID NOT NULL,
    "service" "Service" NOT NULL,
    "entityId" VARCHAR(128) NOT NULL,
    "control" VARCHAR(128) NOT NULL,
    "value" JSONB NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'dispatching',
    "response" JSONB,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Command_pkey" PRIMARY KEY ("id")
);

-- Timestamp-led replay indexes and append-local receipt-time BRIN index.
CREATE INDEX "TelemetryRecord_observedAt_id_idx" ON "TelemetryRecord"("observedAt", "id");
CREATE INDEX "TelemetryRecord_service_observedAt_id_idx" ON "TelemetryRecord"("service", "observedAt", "id");
CREATE INDEX "TelemetryRecord_service_entityId_kind_stream_observedAt_id_idx" ON "TelemetryRecord"("service", "entityId", "kind", "stream", "observedAt", "id");
CREATE INDEX "TelemetryRecord_service_kind_stream_observedAt_id_idx" ON "TelemetryRecord"("service", "kind", "stream", "observedAt", "id");
CREATE INDEX "TelemetryRecord_service_scanId_observedAt_id_idx" ON "TelemetryRecord"("service", "scanId", "observedAt", "id");
CREATE INDEX "TelemetryRecord_receivedAt_idx" ON "TelemetryRecord" USING BRIN ("receivedAt");
CREATE INDEX "Alert_state_acknowledgedAt_severity_observedAt_idx" ON "Alert"("state", "acknowledgedAt", "severity", "observedAt");
CREATE INDEX "Alert_service_observedAt_idx" ON "Alert"("service", "observedAt");
CREATE INDEX "Command_service_requestedAt_idx" ON "Command"("service", "requestedAt");
CREATE INDEX "Command_status_requestedAt_idx" ON "Command"("status", "requestedAt");
