const { io } = require("socket.io-client");

const url = process.env.SERVER_URL || "http://localhost:4000";
const clients = Number(process.env.CLIENTS || 50);
const latencies = [];
const eventCount = { received: 0 };
let connected = 0;

(async () => {
  await Promise.all(Array.from({ length: clients }, (_, index) => new Promise(resolve => {
    const socket = io(url, {
      query: { matchId: "demo", since: "0" },
      transports: ["websocket", "polling"],
      reconnection: false
    });
    socket.on("connect", () => { connected += 1; });
    socket.on("ball", event => {
      eventCount.received += 1;
      const latency = event.createdAt ? Date.now() - new Date(event.createdAt).getTime() : 0;
      if (latency > 0 && latency < 10000) latencies.push(latency);
    });
    setTimeout(() => { socket.disconnect(); resolve(); }, 30000);
  })));

  latencies.sort((a,b) => a-b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  console.log(JSON.stringify({ clients, connected, events: eventCount.received, p95Ms: p95, underOneSecond: p95 < 1000 }, null, 2));
})();
