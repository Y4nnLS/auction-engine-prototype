import WebSocket from "ws";

export type JsonValue = Record<string, any>;

export type TestClient = {
  socket: WebSocket;
  messages: JsonValue[];
  connectionId: string;
  bidderId: string;
  token: string;
};