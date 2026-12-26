import { roomValid } from "./room-protocol.ts";

export { BoardRoom } from "./room.ts";

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/rooms/")) {
      const room = url.pathname.slice("/api/rooms/".length);
      if (!roomValid(room)) return new Response(null, { status: 400 });
      const origin = request.headers.get("Origin");
      if (origin !== null) {
        try {
          if (new URL(origin).host !== url.host)
            return new Response(null, { status: 403 });
        } catch {
          return new Response(null, { status: 403 });
        }
      }
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
        return new Response(null, { status: 426 });
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
