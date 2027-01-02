# Bowl Board

A college football bowl pick'em site for a single league. An account can create multiple named sheets. The first scheduled kickoff locks all sheets, including bowl picks, playoff picks, and championship tiebreakers. Money Line and CFP winners are worth 2 points. Over/Under games award 2 points for the winner and 1 point for the total. Spreads award 2 points for picking the side that covers. A total or spread that lands exactly on the line earns zero points. Possible points remaining counts saved picks that can still score.

Before sheets lock, standings show the running pot, number of people with a sheet, and the release time. Use **Compare sheets** on My Sheets to compare your own picks. After the lock, use **Compare against my sheet** on a standings row or select multiple sheets to view picks side by side. The comparison can show only rows where picks differ.

After the CFP final, sheets tied on points are ranked by how close their guess is to the combined score of both teams. A sheet with a guess ranks ahead of an equally scored sheet without one. Equal differences share a rank. Previously saved two-score guesses are added together automatically.

## Run locally

Install Node.js 24 LTS, open a terminal in the repository and run `npm start`. Visit http://localhost:3000. There are no npm dependencies. You can also run `node local.mjs` directly. Use `npm run build` to generate the deployment bundle.

1. Sign up with a username and enter your password twice to confirm it.
2. Open My sheets and create a named entry. All signed-in players use the same league.
3. To become the local commissioner, run `npm run admin -- "Your username"` in the repository after registering. Open Commissioner in the footer to add bowl matchups and kickoff times.
4. On the Commissioner page, assign each game to a section and add a fun fact for each team. Over/Under requires a total line. Spreads require a signed home-team line. For the CFP, create earlier games first, then link each advancing team to its feeder game. Mark the championship to enable the score tiebreaker.
5. Select a sheet and make your picks. Use Print blank sheet or Print saved sheet, then choose Save as PDF for a US Letter copy.
6. Enter both final scores after kickoff on the Commissioner page. For CFP games, record feeder results first. To grade an older spread or total that only has a winner, enter both final scores.

Upcoming games groups games by status and shows the selected sheet’s winner, spread, and total picks. The Commissioner form sets the venue and viewing channel. Final scores also appear on digital pick sheets.

The production Worker checks the CFBD postseason schedule approximately 15 minutes before kickoff, then polls for final scores every two minutes starting three hours after kickoff. Overlapping games in the same season share one feed request per run. The Worker accepts a concrete revised kickoff for a uniquely matched unfinished game; the original lock is preserved if kickoff has already passed. The feed may lag a postponement announcement or mark a start time TBD without giving a replacement. In those cases, enter the confirmed time using **Reschedule kickoff** in the commissioner lineup. Rescheduling preserves existing picks and results on other games. The automatic job skips sample games, slows down after six hours or when the account has 250 calls left, reserves 100 calls for manual use, and leaves games still unresolved after 48 hours for commissioner review.

The commissioner can search the Realtime Sports API college-football schedule for one Eastern calendar date and copy a result into the game form for review. To enable search, set `SPORTS_API_KEY` in the local process environment or hosting secret configuration. The key stays on the server. For PowerShell, set `$env:SPORTS_API_KEY` in the terminal that launches `npm start`. The search fills the bowl name, teams, kickoff and venue when supplied by the provider. Enter the section, lines, team notes and viewing channel yourself before saving. Manual game entry works without an API key.

Use Add another game or Duplicate last game to prepare several matchups, then Save games. Each accepted game is stored as it is saved. If a later draft fails validation, already saved drafts are removed from the editor and the remaining drafts stay available for correction.

Commissioner Games at `/admin` creates Money Line, Over/Under, and Spread games. Select a type on each draft. For a spread, choose the favorite and enter the positive point value, such as 4.5. The separate Bracket tab at `/admin/bracket` creates playoff games and links advancing teams to earlier saved playoff games. Enter a date, kickoff time, and time zone for each game. Team details sit in side-by-side cards whose headings follow the team names.

Existing group sheets and saved picks carry over as separate entries in the single league. Each migrated sheet keeps its former group name.

Players can make picks before choosing a payment method. A sheet costs $20 to enter the winner-takes-all pot. A commissioner marks received payments under Manage participants. Unpaid and just-for-fun entries keep their points and are ineligible for the pot. Set `PAYMENT_MAIL_ADDRESS` and `PAYMENT_VENMO_LAST4` in the server environment to provide mailing and Venmo verification details to signed-in players. The app records the chosen method and optional estimated mail date. Payments are arranged outside the app.

Set `CFBD_API_KEY` alongside `SPORTS_API_KEY` in the server environment to enrich Find games results with school names, conferences, and overall and conference records. January and February bowls use the prior season year. American moneyline odds are informational.

On the Games tab, **Find CFBD bowl games** loads a postseason season by year. Select a matchup to fill the first draft with available schedule, record, and CFP ranking fields. If lines are available, select a provider and apply its lines to the draft. The scheduled lineup groups games by section with a count and kickoff ordering. **Edit game** uses the same form as creation. For a saved matchup, **Fetch latest CFBD odds** shows available providers. **Apply odds to game** fills the selected section’s fields for review before **Save changes**. Sections and scoring lines can be changed before a game kicks off or receives picks. **Find CFBD final** fills an existing result form for review. This lookup requires a unique completed match for both schools near the saved kickoff.

On the Bracket tab, **Preview CFBD bracket** shows the matchups and winner feeds. Add a complete future bracket to the schedule after reviewing it. CFBD imports include overall and conference records when available. Use **Import team stats** with the saved bracket’s season to fill missing records and conferences, and to refresh regular-season scoring averages and the last five completed results. The player popup reads the saved stats from the league database. The built-in 2025 example previews the historical bracket without a provider key. Where test imports are enabled, **Add test bracket** imports it with each kickoff shifted one year, provided the playoff bracket is empty and those dates are still in the future. The production Wrangler config temporarily enables this for the tester rollout. Remove the test games during the season reset and set `ENABLE_TEST_BRACKET` to `false` before deploying the real schedule. The full schedule continues to determine the sheet deadline.

Local records are in `data/pickem.sqlite`. The local server listens on loopback by default. Game entry and results are manual. No sports feed or paid subscription is required.

## Hosting

### Cloudflare Workers and D1

The checked-in `wrangler.jsonc` targets the existing production Worker and D1 database. The Cloudflare dashboard manages the custom domain and runtime secrets.

To enable automatic deployment, connect `WillAugustine/cfb-pickem` under the existing Worker's **Settings → Build**. Use `main` as the production branch and the repository root as the root directory. Disable preview builds. Set the build command to `npm run build` and the deploy command to `npx --yes wrangler@4.171.0 deploy`. Apply any new D1 migrations separately before merging code that depends on them.

#### Bootstrap a separate installation

Use Node 24 in the repository. Sign in to Cloudflare with Wrangler and create a fresh D1 database:

```powershell
npx wrangler@4.171.0 login
npx wrangler@4.171.0 d1 create bowl-board
Copy-Item wrangler.example.jsonc wrangler.local.jsonc
```

Replace `REPLACE_WITH_D1_DATABASE_ID` in the local `wrangler.local.jsonc` with the ID Wrangler returns. For an existing database, use its ID instead of creating another. Set the Worker and database names to your own and keep the binding named `DB`. Apply the checked-in migrations and deploy the Worker:

```powershell
npx wrangler@4.171.0 d1 migrations apply DB --remote --config wrangler.local.jsonc
npx wrangler@4.171.0 deploy --config wrangler.local.jsonc
```

The build runs automatically. The starter configuration disables the public `workers.dev` and preview URLs. Before attaching the domain, enter `ADMIN_SETUP_KEY` with `npx wrangler@4.171.0 secret put ADMIN_SETUP_KEY --config wrangler.local.jsonc` and paste a randomly generated value of at least 24 characters at the prompt. Use the same command with `CFBD_API_KEY` to enable the commissioner’s schedule and score imports. `SPORTS_API_KEY`, `PAYMENT_MAIL_ADDRESS`, and `PAYMENT_VENMO_LAST4` are optional.

When ready to launch, add the custom domain under the Worker’s **Settings → Domains & Routes**. The domain must be in an active Cloudflare zone on the same account. Register your account on the hosted site, claim commissioner access at `/admin`, and remove the bootstrap secret with `npx wrangler@4.171.0 secret delete ADMIN_SETUP_KEY --config wrangler.local.jsonc`. Verify signup, pick creation, and standings before sharing the link. The hosted database starts empty and has its own commissioner account.

### Other hosts

The same TypeScript request handler runs against local SQLite or a D1 binding named `DB`. The build writes a self-contained Worker at `dist/server/index.js`. For Sites, publish the built Worker with the tracked hosting manifest and Drizzle migration. The hosted database has its own accounts and groups. Provision a random secret of at least 24 characters named `ADMIN_SETUP_KEY` in the hosting environment, register your account, and enter that key at `/admin`. Remove the secret after claiming access. There is no shared default admin password.

For a Node host, run one persistent instance using Node 24, mount a durable directory at `data/`, set `HOST=0.0.0.0` and configure the platform's `PORT`. Start with `node local.mjs`. Terminate HTTPS at the host's reverse proxy, setting PUBLIC_ORIGIN to the public HTTPS origin (for example, https://cfb-bowl-pickem.com). Use the local admin command from the hosting console. Back up SQLite with its online backup facilities. For cfb-bowl-pickem.com, add the domain in the host's custom domain settings, enter its assigned DNS records at your registrar, and enable HTTPS before inviting players.


