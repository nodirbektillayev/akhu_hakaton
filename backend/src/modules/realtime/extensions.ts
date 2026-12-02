import type { Server, Socket } from "socket.io";
import type { AppContext } from "../../context.ts";
import { callsSocket } from "../calls/socket.ts";
import { duelSocket } from "../duel/socket.ts";

/**
 * Feature modules that add Socket.IO events on the shared, authenticated connection
 * (socket.data.user is set; every socket is already in room `user:<id>`).
 * attach() runs once per server and may return a cleanup; onConnection() runs per socket.
 * Handlers must never throw and must validate every payload.
 */
export interface SocketExtension {
  name: string;
  attach?: (io: Server, ctx: AppContext) => (() => void) | void;
  onConnection: (io: Server, socket: Socket, ctx: AppContext) => void;
}

export const SOCKET_EXTENSIONS: readonly SocketExtension[] = [callsSocket, duelSocket];
