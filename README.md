# Token Burn Dashboard

A local-first dashboard for understanding AI token usage by day, source, and type of work. It keeps exact measurements separate from estimates and turns raw usage totals into trends, source splits, peak days, and human-readable comparisons.

## What it shows

- Live Plus allowance, spending controls and the private genealogy workspace on the local dashboard
- Daily token-burn heatmap
- Weekly usage trend
- Totals, peak day, seven-day average, and active days
- Usage split across Codex, Gemini/OpenClaw, and ChatGPT
- Work-driver breakdowns such as shipping, research, review, and writing
- A detailed table for the latest 30 days
- Approximate scale comparisons to make large token counts easier to understand

## Data fidelity

The dashboard labels its sources so measured and estimated values are not presented as equivalent:

| Source | Fidelity | Method |
| --- | --- | --- |
| Codex | Exact | Reads token totals from the local Codex thread database and assigns them to each thread's last-updated day. |
| Gemini/OpenClaw | Exact when metered | Combines session token totals and usage returned by the separate OpenClaw excerpt worker. |
| Gemini export | Estimated | Reads visible conversation text from a private Google Takeout ZIP and estimates tokens at approximately four characters per token. |
| ChatGPT | Estimated | Reads a ChatGPT data export and estimates tokens from message text length at approximately four characters per token. |

All dates are normalized to `America/New_York`.

## Requirements

- Node.js 22.18 or newer (includes SQLite and TypeScript support)
- pnpm 10
- Python 3.9 or newer for data refreshes

## Run locally

Install dependencies and start the development server:

```powershell
pnpm install
pnpm dev
```

Open [the local dashboard](http://127.0.0.1:3000). The live panel requires the desktop Codex app or a Codex CLI signed into Plus.

Create a production build with:

```powershell
pnpm build
pnpm live
```

Both local launchers bind to 127.0.0.1. Use the same Windows user and Codex account for the dashboard and controller. The normal `pnpm start` and Vercel builds show the authenticated, read-only monitor. Local family records and controller actions are available only through the local launchers.

## Remote monitoring

After signing in, choose **Genealogy research → Open workspace**. The Queue, People, Evidence and Journal tabs support read-only search. Use the person filter or open a person's linked records. Search terms stay in the browser. Closing the panel or signing out clears the displayed records. Use the local dashboard for all edits and worker controls.

The Windows sync task exports these four collections separately from the aggregate monitor. It uploads a compressed copy directly to Supabase over HTTPS when the content changes and at least daily while online. [Supabase Vault](https://supabase.com/docs/guides/database/vault) encrypts the copy at rest. The browser requests it from Supabase only while the workspace is open. Database functions restrict reads to the configured dashboard owner and writes to the provisioned device. Supabase administrators with privileged Vault access can also read it. No workspace contents, drafts, or device credentials are included in the Git repository or Vercel build. The copy includes notes and citations but excludes source files. SQLite remains authoritative.

Use the existing email and password for the authorized Supabase Auth account on the Codex project. The browser submits credentials directly to Supabase over HTTPS. The Supabase client renews the session automatically and stores it in this tab’s session storage by default, so reloading the page keeps you signed in. On a private device, select **Keep me signed in on this device** to save the session in local storage across browser restarts. Browser storage contains access and refresh tokens. The dashboard never stores your password. Only the access token goes to the same-origin monitor endpoint, where Supabase verifies access on every read. Use **Sign out** before sharing the device. A revoked session or cleared browser storage requires a new sign-in.

The monitor endpoint checks the user with Supabase and queries the snapshot with that user's token. Row-level security only returns the configured owner's record. Each successful device sync replaces a single snapshot. The payload includes allowance percentages and reset times, budget state and aggregate research counts. It excludes names, notes, questions, source citations, prompts, raw account responses and control commands. After five minutes without an update or a window reset, the page labels readings as stale. Browser refresh checks Supabase and cannot wake the computer.

The [production sign-in page](https://token-burn-dashboard-three.vercel.app/) includes the history refresh date so the nightly publisher can verify its deployment without credentials. Historical daily totals and classifications are still tracked in the public GitHub repository, separately from the private monitor. Keep personal identifying information out of the historical exports. The publishable client key in `lib/monitor/config.ts` grants no access to private snapshots by itself.

### Sync on Windows

The Windows task **Token Burn Monitor Sync** runs every two minutes while the user is signed in and the computer is awake. Windows Script Host starts Node with its console hidden from the outset and returns its exit code to Task Scheduler. The browser and local server can be closed. The task reads the Codex app server and local SQLite counts without starting research. Re-running the installer replaces the launcher while preserving the existing schedule. To sync once, check the scheduled task or reinstall it after moving the project, use

```powershell
pnpm monitor:sync
Get-ScheduledTaskInfo -TaskName 'Token Burn Monitor Sync'
.\scripts\install-monitor.ps1
```

To stop uploading, use `Disable-ScheduledTask -TaskName 'Token Burn Monitor Sync'`. The latest snapshot and workspace copy remain available. The dashboard marks old monitor readings stale and shows the workspace copy time separately. Protect the local `~/.token-burn-dashboard/monitor-device.key` file as a credential, including in backups. It authorizes updates to the monitor and workspace copy. Never commit it or send it to Vercel.

The migration in `supabase/migrations` defines the table and access policies. Provision the one row separately using a confirmed Auth user's UUID and the lowercase SHA-256 hex digest of a fresh, random 64-character hex device credential. Hash the text without a trailing newline. To revoke a device, replace that digest and provision the corresponding new credential locally. No service-role key is used.

## Live allowance and genealogy controls

While the page is visible, it checks both Plus windows every 30 seconds via the local Codex app server. The API can reuse a reading for 10 seconds. Reset times use Eastern time. No language model is invoked for a reading. The charts below the panel continue to use the historical files and their own date selector.

Each window has its own budget of 65% genealogy, 15% other projects and 20% reserve. A further five-point margin reduces the normal genealogy ceiling to 60 points. During the final 30 minutes of a window, unused project points become available in that window only. The controller always keeps projected total usage at or below 75% in both windows. Usage outside the controller can reduce room for new jobs.

The large number is the percentage left on the whole account. The genealogy budget is measured in points of each full allowance. Codex reports aggregate usage, so the controller initially charges each job the larger of its estimate and the observed increase in each window. This can include unrelated activity. The journal keeps those initial charges for audit.

After five minutes without another settlement, a fresh check while idle can reduce each window's running estimate and usage floor to the account total plus one rounding point. Each counter must have advanced since its baseline and be at least as high as its last observed peak. Pauses, restrictions, active jobs, inconsistent resets and stale readings prevent adjustments. Late increases in account usage still reduce available room. An expired window needs a fresh reading with a new reset time. A job crossing a reset counts against the new window.

### Purchased credits on this device

Use `pnpm budget credits-enable` to opt in with a verified positive Codex balance. Use `pnpm budget credits-disable` to stop new paid jobs. Neither command buys credits or changes billing. The initial balance stays fixed across restarts, resets, re-enabling and deposits. The 65/15/20 split and five-point margin leave at most 60% for queue work. The controller also protects the last 40% of the original balance against new genealogy jobs. Other activity on this account can reduce that headroom.

Only an explicit plan limit with a 100% window, a verified balance and no spending stop qualifies. A local budget hold alone never triggers paid work. Any unexhausted window must still fit. Only queued jobs of at most 15 five-hour and 3 weekly points qualify. Each job reserves 20 credits and records the larger of that estimate and the observed balance drop, including on failure. Paid jobs charge only observed changes to included windows. A missing closing balance leaves the job locked for recovery. The local budget database stores the credit audit in millionths. The signed-in dashboard shows the account balance and available genealogy credits. Expand Details for starting allocations, estimated use and work in progress. Only rounded totals sync to the owner-only monitor. Individual job charges stay on this PC.

These checks apply between jobs. They cannot impose a provider spending limit, start an inactive agent, or distinguish other account activity during a job. Check `pnpm budget status` for the current estimate.

### Running a controlled job

The controller works without an open browser. It only governs commands passed to it. It does not intercept regular chats, schedule research, or interrupt a running job. Use short foreground commands that finish their own work before exiting. Estimates are admission checks and a job can overrun them.

```powershell
pnpm budget status
pnpm budget pause
pnpm budget resume
pnpm test
```

To integrate a future worker, supply its estimated five-hour points, weekly points, and a program with arguments. For example, once a worker exists, a single batch estimated to cost 2 five-hour points and 0.25 weekly points could run with

```powershell
pnpm budget run 2 0.25 --wait -- node path/to/worker.mjs
```

Without `--wait`, a blocked launch exits with code 75. With it, the process checks again once per minute until the command fits or the waiting process is stopped. Each job needs a fresh preflight. Missing or stale readings, a manual pause, an outstanding job, or insufficient room in either window block admission. A smaller command can fit when a larger one cannot.

The local ledger lives at `~/.token-burn-dashboard/budget.sqlite`, outside the repository. It holds pause state, the current claim and window balances. No job arguments, credentials or family records are written there. If a process crashes or the closing usage check fails, further jobs stay blocked. Verify the previous job has ended, then run `pnpm budget recover --job-ended` to reconcile it using a fresh reading. This leaves a manual pause intact.

## Local genealogy workspace

Open **Genealogy research → Open workspace** on [the local dashboard](http://127.0.0.1:3000). Add a person using a name or label. The record number distinguishes people with identical names. The four views are searchable.

| View | What it stores |
| --- | --- |
| People | Names, alternate names in notes, and identifying context |
| Evidence | Dated events, places, parent or spouse relationships, a citation and confidence per finding |
| Queue | One research question per task, linked person, priority, two cost estimates and status |
| Journal | Search notes, worker summaries, failed attempts and per-window charges |

For **Parent of**, select the parent first and the child second. Record conflicting accounts as separate findings with their own citations. Dates accept text such as “about 1880”. Confidence is a reviewer judgment. The worker cannot turn its summary into verified evidence through the queue.

Adding or editing records works without an allowance reading. Queuing a question does not launch a worker. The estimates start at 2 five-hour points and 0.25 weekly points as editable examples. Replace these with measured estimates as pilot results become available. Hold a question to skip it temporarily. Cancelled, failed and completed questions remain searchable and can be requeued explicitly. Duplicate checks ignore common differences in case, whitespace and trailing punctuation for the same person.

### Dispatch and recovery

The **Next eligible** indicator uses the displayed allowance. At dispatch, the controller reads both windows again and takes the first fitting task in high, normal, low priority order, oldest first within each priority. Generic jobs and queue jobs share one reservation. A smaller task can run when a larger one would encroach on the reserve. The optional excerpt worker uses the same exclusion lock.

To process one question with a trusted foreground worker, use the following command with the worker's actual path.

```powershell
pnpm budget next --wait -- node path/to/worker.mjs
```

An empty queue exits successfully. Omit `--wait` to return code 75 when blocked. The worker receives one JSON object on standard input containing `taskId`, `question`, `estimate`, `subject` (including notes), the subject's `evidence`, directly linked `relatives` and up to ten recent `history` entries. Only use a worker trusted with these records. The browser cannot specify or run a command.

The worker must exit with code zero and write one JSON object to standard output, for example `{"summary":"No matching entry in the searched index. Check the adjacent parish."}`. Include sources and unsuccessful searches in the summary. The summary limit is 16,000 characters. Invalid output or a nonzero exit marks the task failed. The controller records the result before checking closing usage. Use the recovery command above after an interruption. A stored result survives recovery. Missing results are marked failed for manual review.

### OpenClaw and Gemini excerpts

Use **Search a public archive** for automatic collection. Choose an existing queued question, enter only a deceased person's public given name and surname, and specify up to ten consecutive years from 1800 through 1905. The local scheduler searches [Open Archives](https://www.openarchieven.nl/api/docs/records/search.php?lang=en) for Dutch births or the [Nova Scotia Archives](https://archives.novascotia.ca/vital-statistics/) for births, marriages and deaths in Victoria and Cape Breton counties. The archive receives the historical search fields. The worker does not send the question, notes or family tree.

Each check processes one pending excerpt first, otherwise one search and at most one resulting extraction. It reads one results page, retaining up to three candidate records per search. Search hit totals can include unrelated people. The Dutch adapter checks the child and parent roles against the detailed record. The Nova Scotia adapter uses only names, dates and places in the index. The worker skips known source URLs and duplicate excerpts. The worker sends eligible structured text to Gemini, never raw pages, scans or arbitrary links. A search with no accepted hits does not prove absence. Review the original images before using a draft as evidence.

The archive history shows searches and accepted excerpt counts. Cancel a pending search before it runs, or cancel remaining excerpts separately after a completed search. A failed archive lookup closes without resubmission. The worker never generates new search terms on its own. After it drains its approved queue, it waits for more input without calling a model.

In the local dashboard, open **Genealogy research → Open workspace → OpenClaw · Gemini**. Choose a queued question and paste a short, public historical transcription through 1905. Review every word for living people, contact details or other private information before approving. The year and contact checks only catch common mistakes. Only the normalized excerpt and fixed extraction instructions go to Google. The source URL, task, notes, credentials and drafts stay out of hosted dashboard data.

The worker starts disabled on a new database. It uses the installed Windows OpenClaw SDK and the local `google:default` API key profile. Run `pnpm gemini:check` to test the installed SDK against a local simulated service. Install the hidden scheduler with `.\scripts\install-gemini.ps1` and enable Gemini from the workspace. The task checks for one approved excerpt every ten minutes while signed in. Empty queues make no model calls. Use `pnpm gemini status` to check totals, `pnpm gemini disable` to stop new calls, or `pnpm gemini tick` to run a single check.

The Gemini worker can run during a Codex allocation hold. Both windows must be fresh, the account unrestricted and the shared worker lock free. Manual pause prevents new calls. Each call reserves $0.01 against a $5 monthly UTC estimate before credits. The rate card in `lib/genealogy/gemini.ts` uses [Gemini 3.5 Flash-Lite standard text pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) at $0.30 per million input tokens and $2.50 per million output tokens including thinking. Recheck rates before changing model or SDK. The local estimate excludes other apps, taxes and Google billing adjustments. The dashboard never buys credits or enables auto-reload.

Only exact quotations from the excerpt pass validation. All model output, including follow-up suggestions, is untrusted. A task's `unverifiedExcerpts` are drafts. Compare each draft with the linked source before saving evidence separately. Reviewing an excerpt writes a journal note and leaves the parent question open. Cancel pending excerpts from the panel. Held parent questions cannot dispatch.

An unmetered response retains the full reservation. Failed calls stop further Gemini dispatch until acknowledged. After an interruption, verify the scheduled worker is stopped, then use `pnpm gemini recover` after ten minutes and review the failure locally. Recovery never resends text. A normal dashboard data refresh counts metered calls in daily totals, while the private panel reads the SQLite meter directly.

### Storage and privacy

The private SQLite files are in `~/.token-burn-dashboard/`. Family records live in `genealogy.sqlite` and the allowance ledger lives in `budget.sqlite`. SQLite commits a queue reservation and its matching budget claim together. For a consistent backup, stop local jobs and the dashboard, then copy the entire directory to private storage. Keep both files together when restoring. These files rely on local OS access controls and are not separately encrypted. The existing Git and Vercel publish process does not include them.

## Refresh dashboard data

On Windows, run:

```powershell
.\scripts\refresh-dashboard.ps1
```

The refresh process:

1. Reads locally available Codex and OpenClaw usage records.
2. Selects the newest valid Gemini Takeout export from `D:\Gemini Export`.
3. Selects the newest valid ChatGPT export from `D:\ChatGPT Export`, `D:\Downloads`, and common user Downloads, Documents, and Desktop locations.
4. Applies any manual driver classifications from `data/driver-overrides.json`.
5. Rewrites `data/daily-burn.sample.json` and `data/source-status.json`.
6. Runs a production build to validate the refreshed data.

To use a specific ChatGPT export, set `CHATGPT_EXPORT_PATH` before refreshing:

```powershell
$env:CHATGPT_EXPORT_PATH = "C:\path\to\chatgpt-export.zip"
.\scripts\refresh-dashboard.ps1
```

To use a specific Gemini Takeout ZIP, set `GEMINI_EXPORT_PATH` before refreshing:

```powershell
$env:GEMINI_EXPORT_PATH = "C:\path\to\takeout.zip"
.\scripts\refresh-dashboard.ps1
```

### ChatGPT export inbox

The private ChatGPT export inbox is `D:\ChatGPT Export`. Download the account data ZIP from ChatGPT and leave it in `D:\Downloads` or place it in the private inbox without extracting it, then run:

```powershell
Set-Location "D:\Codex Projects\Active\Token Burn Dashboard"
.\scripts\refresh-dashboard.ps1
```

The ZIP may have any filename; it is only accepted when it contains `conversations.json` or modern split files such as `conversations-000.json`. Raw ChatGPT conversations stay in the D: drive inbox and are never copied into this repository. Only per-day estimated token totals are written to the dashboard data files.

## Publish refreshed data

The guarded publisher refreshes all local sources, validates the production build, commits only the two generated dashboard data files, and pushes `main` so Vercel can redeploy:

```powershell
.\scripts\publish-dashboard.ps1
```

For safety, publishing stops when the repository already contains changes, the current branch is not `main`, the remote cannot be fast-forwarded, the build fails, or the refresh changes an unexpected file. The computer must be awake and connected to the internet when a scheduled local run begins.

## Data format

The UI reads normalized daily rows from `data/daily-burn.sample.json`:

```json
{
  "date": "2026-07-03",
  "codex_tokens": 125000,
  "gemini_openclaw_tokens": 42000,
  "gemini_export_est": 12000,
  "chatgpt_est": 18000,
  "total": 185000,
  "driver": "shipping",
  "evidence": "Codex exact, Gemini/Open Claw exact, ChatGPT estimated; scrubbed shipping day"
}
```

Supported driver labels are `video`, `review`, `research`, `planning`, `writing`, `support`, `admin`, and `shipping`.

Manual driver overrides use a date-to-driver map:

```json
{
  "2026-07-03": "review"
}
```

## Project structure

```text
app/                         Next.js interface
data/                        Normalized usage and source-status files
lib/                         Date windows, aggregation, and token math
scripts/refresh-dashboard.py Data collection and normalization
scripts/refresh-dashboard.ps1 Windows refresh and build helper
scripts/publish-dashboard.ps1 Guarded Git/Vercel publishing helper
```

## Privacy

The refresh scripts read usage data locally. The ChatGPT export inbox is outside this repository, so raw conversations are not included in Git or Vercel deployments. Before publishing or deploying, review the generated files and keep raw exports, environment files, private project names, and other sensitive metadata out of source control. Local Vercel metadata and environment files are excluded by `.gitignore`.

## Deployment

The project is configured for Next.js on Vercel. Once the GitHub repository is connected to a Vercel project, pushes to `main` can trigger production deployments and other branches can produce previews.
