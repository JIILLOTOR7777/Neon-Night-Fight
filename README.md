# NEON NIGHT FIGHT

Upload the patched `public/index.html` from the deployment ZIP before testing.

- Node.js + Express + Socket.IO server
- Both Play and Online use online matchmaking
- Human players are grouped when at least two are waiting
- After 20 seconds without a human opponent, the player starts an online room with AI fighters
- Health check: `/health`

Render uses `npm install` and `npm start`. The free service can sleep when idle.
