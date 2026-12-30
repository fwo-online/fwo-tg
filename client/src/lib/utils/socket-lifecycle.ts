export const SERVER_DISCONNECT_REASON = 'io server disconnect';

type ConnectableSocket = {
  readonly connected: boolean;
  on(event: 'connect', listener: () => void): unknown;
  off(event: 'connect', listener: () => void): unknown;
};

type ReconnectableSocket = Pick<ConnectableSocket, 'connected'> & {
  readonly active: boolean;
  connect(): unknown;
};

type EventSource = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

export type VisibilitySource = EventSource & {
  readonly visibilityState: string;
};

export type OnlineSource = EventSource;

type DisconnectHandlers = {
  onServerDisconnect: () => void;
  onOtherDisconnect: (reason: string) => void;
};

export const handleSocketDisconnect = (reason: string, handlers: DisconnectHandlers) => {
  if (reason === SERVER_DISCONNECT_REASON) {
    handlers.onServerDisconnect();
    return;
  }

  handlers.onOtherDisconnect(reason);
};

export const reconnectIfNeeded = (socket: ReconnectableSocket) => {
  if (!socket.connected && socket.active) {
    socket.connect();
    return true;
  }

  return false;
};

export const attachReconnectListeners = (
  socket: ReconnectableSocket,
  documentSource: VisibilitySource,
  windowSource: OnlineSource,
) => {
  const onVisibilityChange = () => {
    if (documentSource.visibilityState === 'visible') {
      reconnectIfNeeded(socket);
    }
  };

  const onOnline = () => {
    reconnectIfNeeded(socket);
  };

  documentSource.addEventListener('visibilitychange', onVisibilityChange);
  windowSource.addEventListener('online', onOnline);

  return () => {
    documentSource.removeEventListener('visibilitychange', onVisibilityChange);
    windowSource.removeEventListener('online', onOnline);
  };
};

export const subscribeOnSocketConnect = (
  socket: ConnectableSocket,
  handler: () => void | Promise<void>,
) => {
  const listener = () => {
    void handler();
  };

  socket.on('connect', listener);

  if (socket.connected) {
    listener();
  }

  return () => {
    socket.off('connect', listener);
  };
};
