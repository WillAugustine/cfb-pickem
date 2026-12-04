# Bowl Board

A college football bowl pick’em site for groups. Each player has one sheet per group. Select a team to save a pick immediately. The server locks each game at kickoff and awards one point per correct pick. Tied scores share a rank.

## Run locally

Install Node.js 24 LTS, open a terminal in the repository and run `npm start`. Visit http://localhost:3000. There are no npm dependencies. You can also run `node local.mjs` directly. Use `npm run build` to generate the deployment bundle.

1. Sign up with a username and a password of at least 12 characters.
2. Create a group and share its invite code.
3. To become the local commissioner, run `npm run admin -- "Your username"` in the repository after registering. Open Commissioner in the footer to add bowl matchups and kickoff times.
4. Open My sheet, choose the group, and select a team for each game. Print / PDF opens the browser print dialog. Choose Save as PDF for a digital copy.
5. Enter the winner after kickoff on the Commissioner page. The group's standings update when players open or refresh the page.

Local records are in `data/pickem.sqlite`. The local server listens on loopback by default. Game entry and results are manual. No sports feed or paid subscription is required.

## Hosting

The same TypeScript request handler runs against local SQLite or a D1 binding named `DB`. The build writes a self-contained Worker at `dist/server/index.js`. For Sites, publish the built Worker with the tracked hosting manifest and Drizzle migration. The hosted database has its own accounts and groups. Provision a random secret of at least 24 characters named `ADMIN_SETUP_KEY` in the hosting environment, register your account, and enter that key at `/admin`. Remove the secret after claiming access. There is no shared default admin password.

For a Node host, run one persistent instance using Node 24, mount a durable directory at `data/`, set `HOST=0.0.0.0` and configure the platform's `PORT`. Start with `node local.mjs`. Terminate HTTPS at the host's reverse proxy, setting PUBLIC_ORIGIN to the public HTTPS origin (for example, https://cfb-bowl-pickem.com). Use the local admin command from the hosting console. Back up SQLite with its online backup facilities. For cfb-bowl-pickem.com, add the domain in the host's custom domain settings, enter its assigned DNS records at your registrar, and enable HTTPS before inviting players.


