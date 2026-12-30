import { describe, expect, it, mock } from 'bun:test';
import {
  attachReconnectListeners,
  handleSocketDisconnect,
  reconnectIfNeeded,
  subscribeOnSocketConnect,
} from './socket-lifecycle';

type Listener = () => void;

const createSocket = ({ connected = false, active = true } = {}) => {
  let currentConnected = connected;
  let currentActive = active;
  const connectListeners = new Set<Listener>();
  const connect = mock(() => {
    currentConnected = true;
  });

  return {
    get connected() {
      return currentConnected;
    },
    get active() {
      return currentActive;
    },
    setConnected(value: boolean) {
      currentConnected = value;
    },
    setActive(value: boolean) {
      currentActive = value;
    },
    connect,
    on: mock((_event: string, listener: Listener) => {
      connectListeners.add(listener);
    }),
    off: mock((_event: string, listener: Listener) => {
      connectListeners.delete(listener);
    }),
    emitConnect() {
      for (const listener of [...connectListeners]) {
        listener();
      }
    },
    connectListenerCount() {
      return connectListeners.size;
    },
  };
};

const createEventSource = (visibilityState = 'visible') => {
  const listeners = new Map<string, Set<Listener>>();

  return {
    visibilityState,
    addEventListener: mock((type: string, listener: Listener) => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    }),
    removeEventListener: mock((type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener);
    }),
    dispatch(type: string) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener();
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
};

describe('handleSocketDisconnect', () => {
  it("routes 'io server disconnect' to the server disconnect path only", () => {
    const onServerDisconnect = mock(() => {});
    const onOtherDisconnect = mock(() => {});

    handleSocketDisconnect('io server disconnect', {
      onServerDisconnect,
      onOtherDisconnect,
    });

    expect(onServerDisconnect).toHaveBeenCalledTimes(1);
    expect(onOtherDisconnect).not.toHaveBeenCalled();
  });

  it.each(['transport close', 'ping timeout', 'transport error', 'client namespace disconnect'])(
    "does not route '%s' to the server disconnect path",
    (reason) => {
      const onServerDisconnect = mock(() => {});
      const onOtherDisconnect = mock(() => {});

      handleSocketDisconnect(reason, {
        onServerDisconnect,
        onOtherDisconnect,
      });

      expect(onServerDisconnect).not.toHaveBeenCalled();
      expect(onOtherDisconnect).toHaveBeenCalledWith(reason);
    },
  );
});

describe('reconnectIfNeeded', () => {
  it('connects when the socket is disconnected and active', () => {
    const socket = createSocket({ connected: false, active: true });

    expect(reconnectIfNeeded(socket)).toBe(true);
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('does not connect when the socket is already connected', () => {
    const socket = createSocket({ connected: true, active: true });

    expect(reconnectIfNeeded(socket)).toBe(false);
    expect(socket.connect).not.toHaveBeenCalled();
  });

  it('does not connect when automatic reconnection is inactive', () => {
    const socket = createSocket({ connected: false, active: false });

    expect(reconnectIfNeeded(socket)).toBe(false);
    expect(socket.connect).not.toHaveBeenCalled();
  });
});

describe('attachReconnectListeners', () => {
  it('reconnects on visibilitychange only when the page becomes visible', () => {
    const socket = createSocket({ connected: false, active: true });
    const documentSource = createEventSource('hidden');
    const windowSource = createEventSource();

    attachReconnectListeners(socket, documentSource, windowSource);

    documentSource.dispatch('visibilitychange');
    expect(socket.connect).not.toHaveBeenCalled();

    documentSource.visibilityState = 'visible';
    documentSource.dispatch('visibilitychange');
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('reconnects on online when disconnected and active', () => {
    const socket = createSocket({ connected: false, active: true });
    const documentSource = createEventSource('visible');
    const windowSource = createEventSource();

    attachReconnectListeners(socket, documentSource, windowSource);

    windowSource.dispatch('online');
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect on online when connected or inactive', () => {
    const connectedSocket = createSocket({ connected: true, active: true });
    const inactiveSocket = createSocket({ connected: false, active: false });
    const documentSource = createEventSource('visible');
    const windowSource = createEventSource();

    attachReconnectListeners(connectedSocket, documentSource, windowSource);
    attachReconnectListeners(inactiveSocket, documentSource, windowSource);

    windowSource.dispatch('online');

    expect(connectedSocket.connect).not.toHaveBeenCalled();
    expect(inactiveSocket.connect).not.toHaveBeenCalled();
  });

  it('removes listeners on cleanup', () => {
    const socket = createSocket({ connected: false, active: true });
    const documentSource = createEventSource('visible');
    const windowSource = createEventSource();

    const cleanup = attachReconnectListeners(socket, documentSource, windowSource);

    expect(documentSource.listenerCount('visibilitychange')).toBe(1);
    expect(windowSource.listenerCount('online')).toBe(1);

    cleanup();

    expect(documentSource.listenerCount('visibilitychange')).toBe(0);
    expect(windowSource.listenerCount('online')).toBe(0);

    documentSource.dispatch('visibilitychange');
    windowSource.dispatch('online');
    expect(socket.connect).not.toHaveBeenCalled();
  });
});

describe('subscribeOnSocketConnect', () => {
  it('fires immediately when the socket is already connected', () => {
    const socket = createSocket({ connected: true });
    const handler = mock(() => {});

    subscribeOnSocketConnect(socket, handler);

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not fire initially when disconnected and fires on every connect event', () => {
    const socket = createSocket({ connected: false });
    const handler = mock(() => {});

    subscribeOnSocketConnect(socket, handler);

    expect(handler).not.toHaveBeenCalled();

    socket.emitConnect();
    expect(handler).toHaveBeenCalledTimes(1);

    socket.setConnected(false);
    socket.emitConnect();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('stops firing after cleanup', () => {
    const socket = createSocket({ connected: false });
    const handler = mock(() => {});

    const unsubscribe = subscribeOnSocketConnect(socket, handler);
    expect(socket.connectListenerCount()).toBe(1);

    unsubscribe();

    expect(socket.connectListenerCount()).toBe(0);
    socket.emitConnect();
    expect(handler).not.toHaveBeenCalled();
  });
});
