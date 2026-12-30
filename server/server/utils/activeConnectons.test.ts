import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { User } from '@tma.js/init-data-node';
import type { Socket } from '@/server/ws';
import {
  activeConnections,
  registerActiveConnection,
  releaseActiveConnection,
} from './activeConnectons';

const user = { id: 42 } as User;

const createSocket = (owner?: string) => {
  const disconnect = mock(() => {});
  const socket = {
    data: owner ? { character: { owner } } : {},
    disconnect,
  } as unknown as Socket;

  return { socket, disconnect };
};

describe('activeConnections', () => {
  beforeEach(() => {
    activeConnections.clear();
  });

  afterEach(() => {
    activeConnections.clear();
  });

  it('stores the first registered socket', () => {
    const { socket, disconnect } = createSocket('42');

    registerActiveConnection(socket, user);

    expect(activeConnections.get('42')).toBe(socket);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('evicts the previous socket when the same user registers again', () => {
    const first = createSocket('42');
    const second = createSocket('42');

    registerActiveConnection(first.socket, user);
    registerActiveConnection(second.socket, user);

    expect(first.disconnect).toHaveBeenCalledWith(true);
    expect(second.disconnect).not.toHaveBeenCalled();
    expect(activeConnections.get('42')).toBe(second.socket);
  });

  it('does not evict when the same socket registers again', () => {
    const { socket, disconnect } = createSocket('42');

    registerActiveConnection(socket, user);
    registerActiveConnection(socket, user);

    expect(disconnect).not.toHaveBeenCalled();
    expect(activeConnections.get('42')).toBe(socket);
  });

  it('releases the map entry when the socket matches', () => {
    const { socket } = createSocket('42');
    registerActiveConnection(socket, user);

    releaseActiveConnection(socket);

    expect(activeConnections.has('42')).toBe(false);
  });

  it('keeps the map entry when a stale socket is released', () => {
    const first = createSocket('42');
    const second = createSocket('42');
    registerActiveConnection(first.socket, user);
    registerActiveConnection(second.socket, user);

    releaseActiveConnection(first.socket);

    expect(activeConnections.get('42')).toBe(second.socket);
  });

  it('is a no-op when the socket has no character', () => {
    const { socket } = createSocket();
    const other = createSocket('42');
    registerActiveConnection(other.socket, user);

    releaseActiveConnection(socket);

    expect(activeConnections.get('42')).toBe(other.socket);
  });
});
