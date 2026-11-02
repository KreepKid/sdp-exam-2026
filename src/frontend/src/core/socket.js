import { io } from 'socket.io-client';
import { EVENTS } from '@arl/shared';
import { replayLocked } from './replay/replayStore.js';

export const socket = io({ autoConnect: false, transports: ['websocket'], reconnection: true });

export function request(event, payload) {
  // Hard lockout for live commands: while a replay window is active the UI hides and disables every
  // control, and this single choke point refuses a control event even if one is emitted programmatically.
  // Nothing is sent, so the backend never authorises and never publishes to the broker.
  if (event === EVENTS.CONTROL && replayLocked()) {
    return Promise.reject(new Error('Replay mode: live controls are locked. Return to live before sending commands.'));
  }
  if (!socket.connected) return Promise.reject(new Error('Backend is disconnected. No action was sent.'));
  return new Promise((resolve, reject) => {
    // Volatile prevents offline replay of sensitive actions. Never automatically retry a command.
    socket.volatile.timeout(15000).emit(event, payload, (error, response) => {
      if (error) return reject(new Error('Response timed out. Outcome is unknown; check command status before retrying.'));
      if (!response?.ok) return reject(new Error(response?.error?.message || 'Request failed.'));
      resolve(response.data);
    });
  });
}
