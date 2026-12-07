export default {
  async fetch(request, env) {
    // 1. WebSocket接続（リアルタイム通信・ルームブロードキャスト）
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      server.accept();

      server.addEventListener("message", (event) => {
        server.send(event.data);
      });

      return new Response(null, {
        status: 101,
        webSocket: client,
      });
    }

    // 2. ブラウザからの生存確認
    return new Response("PoliBlocks Game Server (Cloudflare Workers) is Running!", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
