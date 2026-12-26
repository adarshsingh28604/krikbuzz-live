# Krikbuzz Live

A mobile-first real-time cricket match centre built with React + Vite, Express, MongoDB, Socket.IO and optional OpenRouter-powered AI.

## Requirements
- Node.js 20+
- MongoDB (local or Atlas)
- npm

## Run locally

### 1. Backend
```bash
cd server
cp .env.example .env
npm install
npm run dev
```
The API runs at `http://localhost:4000`. The demo simulator starts automatically and emits at least one delivery every 3 seconds.

### 2. Frontend
```bash
cd client
cp .env.example .env
npm install
npm run dev
```
Open `http://localhost:5173`.

## Admin account
Signups are always `fan`. To create an admin, set `ADMIN_EMAIL` in the server `.env` and sign up using that exact email. The server assigns the admin role; clients cannot request it.

## API contract
- `GET /api/health`
- `POST /api/auth/signup` `{email,password,name}`
- `POST /api/auth/login` `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>`
- `WS /ws?matchId=demo&since=<seq>` (Socket.IO transport)
- `POST /api/matches/:id/predictions` `{innings,over,bucket}`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{text}`
- `POST /api/matches/:id/ask` `{question}`
- `POST /api/matches/:id/simulate` (admin only)

## Notes
- Every persisted delivery has a monotonically increasing `seq`.
- WebSocket reconnect replays missed balls in sequence order before queued live events.
- Scoreboard overs count legal deliveries only. Wides/no-balls are not legal deliveries.
- Predictions lock as soon as the first delivery of an over is persisted. Scoring: 10 exact, 3 adjacent bucket.
- AI is optional. Without `OPENROUTER_API_KEY`, deterministic grounded fallback commentary/Q&A and basic moderation are used.
- For production, use Redis adapter for Socket.IO across instances, shared rate limiting, a durable queue for AI work, TLS, secrets management and load testing.

## Tests
```bash
cd server
npm test
```

## Automated load test
Start the backend locally or against a deployment, then run:
```bash
cd server
SERVER_URL=http://localhost:4000 CLIENTS=50 npm run load:test
```
The script connects 50 (or `CLIENTS`) Socket.IO clients and reports the 95th-percentile event latency.

## Deployment

### MongoDB Atlas
1. Create an Atlas cluster and database user.
2. Add the application host/IP to Atlas Network Access.
3. Set `MONGODB_URI` to the Atlas SRV connection string.

### Backend
Set these production variables:
- `PORT`
- `MONGODB_URI`
- `JWT_SECRET` (generate a random secret; never reuse the development value)
- `CLIENT_ORIGIN` (comma-separated exact frontend origins)
- `ADMIN_EMAIL`
- `OPENROUTER_API_KEY` (optional)
- `OPENROUTER_MODEL` (optional)

Run `npm install --omit=dev && npm start` for the server process.

### Frontend
Set `VITE_API_URL` to the public backend origin, build with `npm run build`, and deploy `client/dist` to a static host.

If Socket.IO has more than one backend instance, add a shared Redis Socket.IO adapter and shared rate-limit store before production scaling.
