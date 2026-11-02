import { create } from 'zustand';

function mergeRecords(state, rows) {
  const latest = { ...state.latest };
  const sizes = { ...state.sizes };
  let bytes = state.bytes;
  const remove = (key) => { bytes -= sizes[key] ?? 0; delete sizes[key]; delete latest[key]; };
  for (const row of rows) {
    if (row.deleted) { remove(row.topic); continue; }
    if (latest[row.topic] && row.receivedAt < latest[row.topic].receivedAt) continue;
    remove(row.topic);
    const size = JSON.stringify(row).length * 2;
    if (size > 8 * 1024 * 1024) continue;
    latest[row.topic] = row; sizes[row.topic] = size; bytes += size;
  }
  for (const key of Object.keys(latest)) {
    if (Object.keys(latest).length <= 2000 && bytes <= 8 * 1024 * 1024) break;
    remove(key);
  }
  return { latest, sizes, bytes };
}

export const useLiveStore = create((set) => ({
  connected: false,
  status: null,
  error: '',
  latest: {},
  sizes: {},
  bytes: 0,
  topologies: {},
  commands: {},
  connection: (connected) => set({ connected }),
  setStatus: (status) => set({ status }),
  setError: (error) => set({ error }),
  records: (rows) => set((state) => mergeRecords(state, rows)),
  replaceRecords: (rows) => set(mergeRecords({ latest: {}, sizes: {}, bytes: 0 }, rows)),
  topology: ({ service, topology }) => set((state) => ({ topologies: { ...state.topologies, [service]: topology } })),
  command: (ack) => set((state) => ({ commands: Object.fromEntries([
    ...Object.entries(state.commands).filter(([id]) => id !== ack.command_id), [ack.command_id, ack],
  ].slice(-50)) })),
}));
