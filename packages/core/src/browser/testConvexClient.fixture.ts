import { ConvexClient } from "convex/browser";

/**
 * A WebSocket stand-in that opens on the next tick and records the messages
 * a Convex client sends.
 */
class FakeWebSocket {
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(public url: string) {
    setTimeout(() => this.onopen?.(new Event("open")));
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.onclose?.({ code: 1000, reason: "" });
  }
}

/**
 * Returns a `ConvexClient` for a given deployment URL, and an `authMessages`
 * function. The Convex client connects over a fake socket, so it never
 * reaches the network. `authMessages` returns the `Authenticate` messages
 * that the Convex client sent, as `User:<token>` or `None`.
 */
export function testConvexClient(url: string) {
  const sockets: FakeWebSocket[] = [];
  const webSocketConstructor = class extends FakeWebSocket {
    constructor(socketUrl: string) {
      super(socketUrl);
      sockets.push(this);
    }
  };
  const convex = new ConvexClient(url, {
    webSocketConstructor: webSocketConstructor as unknown as typeof WebSocket,
    unsavedChangesWarning: false,
  });
  return {
    convex,
    authMessages: () =>
      sockets
        .flatMap((socket) => socket.sent)
        .map(
          (data) =>
            JSON.parse(data) as {
              type: string;
              tokenType?: string;
              value?: string;
            },
        )
        .filter((message) => message.type === "Authenticate")
        .map((message) =>
          message.tokenType === "User" ? `User:${message.value}` : "None",
        ),
  };
}

/** Returns an access token in the JWT format for a given session id. */
export function accessToken(sessionId: string, version = 1): string {
  const payload = btoa(JSON.stringify({ sub: sessionId, version }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `header.${payload}.signature`;
}
