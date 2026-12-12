# NEON NIGHT FIGHT — Online Matchmaking

## Deploy to Render
1. Push the contents of this folder to the root of `JIILLOTOR7777/Neon-Night-Fight` on GitHub.
2. Render Web Service: Build `npm install`, Start `npm start`.
3. Health check: `/health`. `render.yaml` is included for Blueprint deployment.

## Matchmaking
- Queue is controlled by the server, not by individual browsers.
- Up to 6 humans are grouped in FIFO order; 2 or more waiting players are matched together.
- A solo player is matched with AI fillers after 20 seconds.
- The server sends one shared match-room ID to every human in the match.
- Existing Socket.IO room relay synchronizes player presence and combat events.

## Important game note
The current game's AI fighters are still simulated locally by each browser. Human players share the same match room and their player/combat events are relayed, but AI movement is not yet authoritative/server-simulated. A later server-authoritative AI pass is needed for every client to see identical bot decisions.

Render Free services may sleep while idle; the first connection after inactivity can take longer.
