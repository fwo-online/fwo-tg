import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { Socket } from '@/server/ws';
import {
  activeConnections,
  registerActiveConnection,
  releaseActiveConnection,
} from './activeConnectons';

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

    registerActiveConnection(socket, '42');

    expect(activeConnections.get('42')).toBe(socket);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('evicts the previous socket when the same user registers again', () => {
    const first = createSocket('42');
    const second = createSocket('42');

    registerActiveConnection(first.socket, '42');
    registerActiveConnection(second.socket, '42');

    expect(first.disconnect).toHaveBeenCalledWith(true);
    expect(second.disconnect).not.toHaveBeenCalled();
    expect(activeConnections.get('42')).toBe(second.socket);
  });

  it('does not evict when the same socket registers again', () => {
    const { socket, disconnect } = createSocket('42');

    registerActiveConnection(socket, '42');
    registerActiveConnection(socket, '42');

    expect(disconnect).not.toHaveBeenCalled();
    expect(activeConnections.get('42')).toBe(socket);
  });

  it('does not evict connections of another user', () => {
    const first = createSocket('42');
    const second = createSocket('43');

    registerActiveConnection(first.socket, '42');
    registerActiveConnection(second.socket, '43');

    expect(first.disconnect).not.toHaveBeenCalled();
    expect(activeConnections.get('42')).toBe(first.socket);
    expect(activeConnections.get('43')).toBe(second.socket);
  });

  it('releases the map entry when the socket matches', () => {
    const { socket } = createSocket('42');
    registerActiveConnection(socket, '42');

    releaseActiveConnection(socket);

    expect(activeConnections.has('42')).toBe(false);
  });

  it('keeps the map entry when a stale socket is released', () => {
    const first = createSocket('42');
    const second = createSocket('42');
    registerActiveConnection(first.socket, '42');
    registerActiveConnection(second.socket, '42');

    releaseActiveConnection(first.socket);

    expect(activeConnections.get('42')).toBe(second.socket);
  });

  it('is a no-op when the socket has no character', () => {
    const { socket } = createSocket();
    const other = createSocket('42');
    registerActiveConnection(other.socket, '42');

    releaseActiveConnection(socket);

    expect(activeConnections.get('42')).toBe(other.socket);
  });
});
