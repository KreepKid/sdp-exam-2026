import { io } from 'socket.io-client';

export const socket = io({ autoConnect: false, transports: ['websocket'], reconnection: true });

export function request(event, payload) {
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
