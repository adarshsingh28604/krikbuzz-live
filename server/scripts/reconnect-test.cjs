const http = require("http");
const { io } = require("socket.io-client");

const url = process.env.SERVER_URL || "http://localhost:4000";

function getJson(path) {
  return new Promise((resolve, reject) => {
    http.get(url + path, response => {
      let body = "";
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    }).on("error", reject);
  });
}

(async () => {
  const initial = await getJson("/api/matches/demo/balls?since=0");
  const since = initial.balls.at(-1)?.seq || 0;
  const first = io(url, { query: { matchId: "demo", since: String(since) }, transports: ["websocket"] });
  first.on("connect", () => first.disconnect());

  setTimeout(async () => {
    const missed = await getJson(`/api/matches/demo/balls?since=${since}`);
    const expected = missed.balls.map(ball => ball.seq);
    const replay = io(url, { query: { matchId: "demo", since: String(since) }, transports: ["websocket"] });
    const received = [];
    replay.on("ball", event => received.push(event.seq));

    setTimeout(() => {
      replay.disconnect();
      const duplicates = received.filter((seq, index) => received.indexOf(seq) !== index);
      const missing = expected.filter(seq => !received.includes(seq));
      console.log(JSON.stringify({
        beforeDisconnectSeq: since,
        expected,
        received,
        duplicates,
        missing,
        passed: duplicates.length === 0 && missing.length === 0
      }, null, 2));
    }, 6000);
  }, 3500);
})();
