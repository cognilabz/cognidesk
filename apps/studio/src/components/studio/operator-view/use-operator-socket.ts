import { useCallback, useEffect, useRef } from "react";

type OperatorSocketOptions<TEvent> = {
  parseEvent: (value: unknown) => TEvent;
  onEvent: (event: TEvent) => void;
  onUnexpectedClose: () => void;
};

export function useOperatorSocket<TEvent>(options: OperatorSocketOptions<TEvent>) {
  const socketRef = useRef<WebSocket | null>(null);
  const connectionRef = useRef<Promise<WebSocket> | null>(null);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const disconnect = useCallback(() => {
    const socket = socketRef.current;
    connectionRef.current = null;
    socketRef.current = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close(1000, "Studio view closed");
    }
  }, []);

  useEffect(() => disconnect, [disconnect]);

  const connect = useCallback(() => {
    const current = socketRef.current;
    if (current?.readyState === WebSocket.OPEN) return Promise.resolve(current);
    if (current?.readyState === WebSocket.CONNECTING && connectionRef.current) return connectionRef.current;

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${window.location.host}/api/studio/operator/ws`);
    socketRef.current = socket;

    const connection = new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      socket.onopen = () => {
        settled = true;
        connectionRef.current = null;
        resolve(socket);
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          connectionRef.current = null;
          reject(new Error("Operator socket failed"));
        }
      };
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        connectionRef.current = null;
        if (!settled) {
          settled = true;
          reject(new Error("Operator socket closed before connecting"));
          return;
        }
        callbacksRef.current.onUnexpectedClose();
      };
      socket.onmessage = (message) => {
        void readSocketMessage(message.data)
          .then((raw) => callbacksRef.current.parseEvent(JSON.parse(raw) as unknown))
          .then((event) => callbacksRef.current.onEvent(event))
          .catch(() => {
            // Invalid server frames are ignored; they must not break later events.
          });
      };
    });
    connectionRef.current = connection;
    return connection;
  }, []);

  return { connect, disconnect };
}

async function readSocketMessage(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof Blob) return data.text();
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  throw new Error("Unsupported Operator socket frame");
}
