import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { PrismaClient } from '@prisma/client';
import mqtt from 'mqtt';
import { Server } from 'socket.io';
import { EVENTS } from '@arl/shared';
import { BatchWriter } from './BatchWriter.js';
import { LatestCache } from './LatestCache.js';
import { publicError, toWire } from './errors.js';
import { createMqttRouter, subscriptions } from '../mqtt/router.js';
import { createServiceRegistry } from '../services/index.js';
import { ResearcherVerifier } from '../security/ResearcherVerifier.js';
import { AlertService } from '../alerts/AlertService.js';
import { CommandService } from '../controls/CommandService.js';
import { createReplayRouter } from '../replay/router.js';
import { registerSocketHandlers } from '../transport/socketHandlers.js';

export class CoreShell {
  constructor(config) {
    this.config = config;
    this.registry = createServiceRegistry();
    this.prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
    this.app = express();
    this.http = createServer(this.app);
    this.io = new Server(this.http, {
      cors: { origin: config.FRONTEND_ORIGIN }, maxHttpBufferSize: 32768,
      allowRequest: (req, callback) => callback(null,
        !req.headers.origin || req.headers.origin === config.FRONTEND_ORIGIN),
    });
    this.mqtt = mqtt.connect(`${config.MQTT_PROTOCOL}://${config.MQTT_BROKER_ADDRESS}:${config.MQTT_BROKER_PORT}`, {
      username: config.MQTT_BROKER_USER || undefined,
      password: config.MQTT_BROKER_PASSWORD || undefined,
      clientId: config.MQTT_CLIENT_ID,
      manualConnect: true, reconnectPeriod: 2000, connectTimeout: 10000,
      clean: true, queueQoSZero: false, resubscribe: false,
    });
    this.verifier = new ResearcherVerifier({ baseUrl: config.ARL_API_URL, timeoutMs: config.ARL_API_TIMEOUT_MS });
    this.alerts = new AlertService({ prisma: this.prisma, verifier: this.verifier,
      emit: (alert) => this.io.emit(EVENTS.ALERT, toWire(alert)) });
    this.commands = new CommandService({ prisma: this.prisma, mqtt: this.mqtt,
      registry: this.registry, verifier: this.verifier,
      emit: (ack) => this.io.emit(EVENTS.COMMAND_ACK, ack) });
    this.latest = new LatestCache();
    this.topologies = new Map();
    this.invalidMessages = 0;
    this.databaseReady = false;
    this.subscribed = false;
    this.writer = new BatchWriter({
      intervalMs: config.BATCH_INTERVAL_MS, batchSize: config.BATCH_SIZE,
      maxRecords: config.MAX_BUFFER_RECORDS, maxBytes: config.MAX_BUFFER_BYTES,
      onError: () => { this.databaseReady = false; },
      write: (records) => this.persist(records),
    });
    this.routeMessage = createMqttRouter({
      registry: this.registry, maxPayloadBytes: config.MAX_MQTT_PAYLOAD_BYTES,
      onRecord: (record) => this.ingest(record),
      onTopology: (service, topology) => {
        this.topologies.set(service, topology);
        this.io.emit(EVENTS.TOPOLOGY, { service, topology });
      },
      onAck: (route, payload) => this.commands.acceptAcknowledgment(route, payload),
      onTombstone: (route) => {
        const topic = `arl/${route.service}/${route.entityId}/state/${route.stream}`;
        this.latest.delete(topic);
        this.io.emit(EVENTS.STATE, { ...route, topic, deleted: true });
      },
      onInvalid: () => { this.invalidMessages += 1; },
    });
    this.configureHttp();
    this.finishActions = registerSocketHandlers(this);
  }

  configureHttp() {
    this.app.disable('x-powered-by');
    this.app.use(helmet(), cors({ origin: this.config.FRONTEND_ORIGIN }));
    this.app.get('/healthz', (_req, res) => {
      const status = this.status();
      res.status(status.ready ? 200 : 503).json(status);
    });
    this.app.use('/api', rateLimit({ windowMs: 60000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));
    this.app.use('/api/replay', createReplayRouter(this.prisma));
    this.app.get('/api/alerts', async (_req, res) => res.json(toWire(await this.alerts.snapshot())));
    this.app.get('/api/commands/:id', async (req, res) => {
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'invalid_id' });
      const command = await this.prisma.command.findUnique({ where: { id: req.params.id } });
      res.status(command ? 200 : 404).json(command ?? { error: 'not_found' });
    });
    this.app.get('/api/services', (_req, res) => res.json([...this.registry.values()]
      .map((plugin) => ({ id: plugin.id, controls: [...plugin.controls.keys()] }))));
    this.app.use('/resources', express.static(fileURLToPath(new URL('../../../docs/arl-resources', import.meta.url))));
    this.app.use((error, _req, res, _next) => {
      res.status(error.status ?? (error.name === 'ZodError' ? 400 : 503)).json({ error: publicError(error) });
    });
  }

  async persist(records) {
    const updates = await this.prisma.$transaction(async (tx) => {
      await tx.telemetryRecord.createMany({ data: records, skipDuplicates: true });
      const alerts = [];
      for (const record of records) {
        if (record.kind === 'events' && record.stream === 'alert') {
          const alert = await this.alerts.project(tx, record);
          if (alert) alerts.push(alert);
        }
      }
      return alerts;
    }, { isolationLevel: 'Serializable', timeout: 20000 });
    this.databaseReady = true;
    for (const alert of updates) this.io.emit(EVENTS.ALERT, toWire(alert));
  }

  ingest(record) {
    const accepted = this.writer.enqueue(record);
    const wire = toWire({ ...record, persistence: accepted ? 'buffered' : 'rejected' });
    if (record.kind === 'telemetry' || record.kind === 'state') this.latest.set(record.topic, wire);
    const event = record.kind === 'telemetry' ? EVENTS.TELEMETRY : record.kind === 'state' ? EVENTS.STATE : EVENTS.EVENT;
    if (record.kind === 'telemetry') this.io.volatile.emit(event, wire);
    else this.io.emit(event, wire);
    // Alert arrivals expedite a batch; ordinary high-frequency telemetry stays on the 5–10s timer.
    if (accepted && record.kind === 'events' && record.stream === 'alert') void this.writer.flush();
    return accepted;
  }

  status() {
    const buffer = this.writer.stats();
    const commandBuffer = this.commands.acks.stats();
    return {
      ready: this.databaseReady && this.mqtt.connected && this.subscribed && !this.stopping &&
        buffer.consecutiveFailures === 0 && commandBuffer.consecutiveFailures === 0,
      database: this.databaseReady, broker: this.mqtt.connected, subscribed: this.subscribed,
      buffer, commandBuffer, invalidMessages: this.invalidMessages,
    };
  }

  async snapshot() {
    // Capture caches before the await; frontend merges newer deltas by timestamp/revision.
    const latest = this.latest.values();
    const topologies = Object.fromEntries(this.topologies);
    return { latest, topologies, ...await this.alerts.snapshot(), status: this.status() };
  }

  async start() {
    await this.prisma.$connect();
    await this.prisma.telemetryRecord.count({ take: 1 });
    this.databaseReady = true;
    for (const plugin of this.registry.values()) await plugin.start();
    this.writer.start();
    this.mqtt.on('message', this.routeMessage);
    this.mqtt.on('connect', () => {
      this.mqtt.subscribe(subscriptions([...this.registry.keys()]), { qos: 1 }, (error, grants) => {
        this.subscribed = !error && grants?.every((grant) => grant.qos !== 128);
      });
    });
    this.mqtt.on('close', () => { this.subscribed = false; });
    this.mqtt.on('error', () => { this.subscribed = false; });
    this.mqtt.connect();
    await new Promise((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(this.config.PORT, '0.0.0.0', resolve);
    });
    this.healthTimer = setInterval(() => { void this.checkHealth(); }, 5000);
    this.healthTimer.unref();
  }

  async checkHealth() {
    if (this.checkingHealth || this.stopping) return;
    this.checkingHealth = true;
    try { await this.prisma.$queryRaw`SELECT 1`; this.databaseReady = true; }
    catch { this.databaseReady = false; }
    finally { this.checkingHealth = false; }
    for (const socket of this.io.sockets.sockets.values()) {
      if (socket.conn.writeBuffer.length > 1000) socket.disconnect(true);
    }
    this.io.emit(EVENTS.STATUS, this.status());
  }

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    clearInterval(this.healthTimer);
    await this.finishActions();
    this.mqtt.removeListener('message', this.routeMessage);
    await this.mqtt.endAsync(true);
    for (const plugin of this.registry.values()) await plugin.stop();
    const flushed = await this.writer.close();
    const acksFlushed = await this.commands.close();
    await new Promise((resolve) => this.io.close(resolve));
    await this.prisma.$disconnect();
    if (!flushed || !acksFlushed) throw new Error('Shutdown left unpersisted buffered records');
  }
}
