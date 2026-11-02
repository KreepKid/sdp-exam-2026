import { RtaService } from './rta/index.js';
import { MheService } from './mhe/index.js';
import { OwtService } from './owt/index.js';

export function createServiceRegistry() {
  const plugins = [new RtaService(), new MheService(), new OwtService()];
  return new Map(plugins.map((plugin) => [plugin.id, plugin]));
}
