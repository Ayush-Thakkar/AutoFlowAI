# AutoFlow AI backend

An Express and MongoDB API for account signup/login, workspaces, collaboration, and workflow execution. Workflow runs can include AI, HTTP, condition, delay, data-table, email, and call steps. Email actions are sent by the backend; call actions are handed to the optional Windows companion.

## MVC structure

- `models/Workflow.js` defines the MongoDB workflow record.
- `models/ExecutionHistory.js` stores outcomes for scheduled email and phone actions.
- `models/Workspace.js` groups a user's workflows into separate spaces.
- `models/User.js` stores account details, password hashes, notification preferences, and allowed collaborators.
- `models/PartnerInvite.js` stores hashed, expiring collaborator invitation tokens.
- `models/Credential.js`, `models/Variable.js`, `models/DataTable.js`, and `models/StoredValue.js` store per-account credentials, reusable variables and tables, and workspace-scoped workflow values. Credential and secret-variable contents are excluded from normal query results and encrypted at rest.
- `models/NodeTestExecution.js` stores individual-step evaluator results separately from full workflow run history.
- `controllers/workflowController.js` handles request validation and CRUD operations.
- `controllers/workspaceController.js` lists, creates, renames, deletes, and resolves workspaces.
- `controllers/authController.js` handles signup, login, logout, and current-user requests.
- `controllers/settingsController.js` handles profile/password changes, notification preferences, and collaborator access.
- `controllers/personalController.js` manages registered credentials, node-test history, variables, data tables, and Autofix requests.
- `routes/workflowRoutes.js` maps API paths to controller functions.
- `routes/workspaceRoutes.js` maps authenticated workspace API paths.
- `middleware/requireAuth.js` verifies the signed-in user before protected operations.
- `services/emailService.js` sends reminder emails through SMTP.
- `services/workspaceService.js` creates the default workspace and assigns older workflows to it.
- `services/sharedAccessService.js` resolves workspace owners who have granted the signed-in user access.
- `jobs/workflowReminderJob.js` checks due actions, records their results, and advances recurring schedules.
- `server.js` connects to MongoDB, mounts routes, and starts the reminder job.

## Requirements and setup

You need Node.js and MongoDB (local or Atlas). SMTP settings are optional and are required for email workflow actions and collaborator invitations. Signup and login use an `AUTH_SECRET` for signed, HTTP-only session cookies.

1. Install dependencies with `npm install`.
2. In PowerShell, copy the example only if you do not already have a local `.env`:

   ```powershell
   if (!(Test-Path .env)) { Copy-Item .env.example .env } else { Write-Host ".env already exists; keeping it." }
   ```
3. Set `MONGODB_URI` to your local MongoDB URL or Atlas connection string.
4. Generate a private session secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and put its output in `AUTH_SECRET`. Never commit the value in `.env`.
5. For saved credentials and secret variables, optionally set a separate random `CREDENTIALS_KEY` and keep it stable. If omitted, the encryption key is derived from `AUTH_SECRET`; changing that secret later makes encrypted values unreadable. Do not add or change `CREDENTIALS_KEY` on an existing database without migrating saved secrets.
6. Set `FRONTEND_ORIGIN` to the exact frontend origin printed by Vite (usually `http://localhost:5173`).
7. To enable email actions and invitations, fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASS`. `EMAIL_FROM` is optional and defaults to `SMTP_USER`.
8. Start the API with `npm run dev`. It listens at `http://localhost:5000`.

Passwords are stored as salted scrypt hashes, never as plain text. Login uses a signed, HTTP-only cookie that expires after seven days. Workflow endpoints require that cookie. Owners see their own workflows; invited members can view shared workflows, while admins can edit/delete them and manage partner access. The frontend sends cookies over the configured CORS origin. For a production frontend/API hosted on separate sites, use HTTPS, set `NODE_ENV=production`, and set `COOKIE_SAME_SITE=none`; for local development, keep `COOKIE_SAME_SITE=lax`.

The scheduler checks every minute by default. Set `EMAIL_CHECK_INTERVAL_MS` to change the interval (minimum 5 seconds). The process must remain running for scheduled actions to be processed. At the scheduled time, email actions are sent and call actions are queued for the Windows companion. The companion acknowledges a call after handing it to the PC's default `tel:` handler. The server does not initiate or pay for calls. Recurring schedules support daily, weekly, and monthly runs in the workflow's saved timezone.

## Workflow fields

- `name`: required, up to 100 characters.
- `description`: optional, up to 500 characters.
- `category`: optional grouping label, defaults to `General`, up to 50 characters.
- `tags`: up to 10 short labels that can be searched from the workflow list.
- `status`: `Active` or `Paused`, defaults to `Active`.
- `triggerAt`: date/time when workflow actions should run.
- `actions`: an ordered array of `ai`, `http`, `condition`, `delay`, `table`, `value`, `email`, or `call` steps. Data Tables can read recent rows, append one row, or append up to 100 JSON object rows per run (500 total rows per table). Store Value can set, get, or delete a typed value within the workflow's workspace; later steps can reference it with `{{value.key}}`. Email actions have a recipient, subject, and message. Call actions have an international-format phone number; scheduled calls are handed to the local Windows companion through a `tel:` link.
- `recurrence`: `once` (default), `daily`, `weekly`, or `monthly`.
- `timeZone`: IANA timezone used to keep recurring runs at the same local clock time (the frontend uses the browser timezone).
- `notificationEmail` and `emailSentAt`: retained for compatibility with older workflow records.

Only Active workflows run scheduled actions. Paused workflows wait until activated. Email and call actions can be added independently to the same workflow. The companion must be installed and running on the PC that should open the call app. The user may still need to confirm the call, and their carrier plan may charge for it.

## API routes

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Create an account and start a session |
| `POST` | `/api/auth/login` | Sign in |
| `POST` | `/api/auth/logout` | Clear the session cookie |
| `GET` | `/api/auth/me` | Get the signed-in account |
| `PATCH` | `/api/auth/profile` | Update profile name |
| `PATCH` | `/api/auth/password` | Change password after confirming the current password |
| `PATCH` | `/api/auth/notifications` | Update invitation acceptance email preference |
| `GET` | `/api/auth/partners?ownerId=...` | List partners/invites for self or an admin-managed account |
| `POST` | `/api/auth/partners/invites` | Send a 7-day collaborator email invitation |
| `GET` | `/api/auth/invitations` | List invitations addressed to the signed-in user's email |
| `GET` | `/api/auth/invitations/blocked` | List active rejected-invitation cooldowns for the signed-in user |
| `POST` | `/api/auth/invitations/:inviteId/unblock` | Let the invite sender invite the signed-in user again before the cooldown ends |
| `POST` | `/api/auth/invitations/:inviteId/accept` | Accept a collaboration invitation |
| `POST` | `/api/auth/invitations/:inviteId/reject` | Reject an invitation and start a 7-day resend cooldown |
| `PATCH` | `/api/auth/partners/:partnerId?ownerId=...` | Change a partner's role |
| `DELETE` | `/api/auth/partners/:partnerId?ownerId=...` | Remove partner access |
| `DELETE` | `/api/auth/partners/invites/:inviteId?ownerId=...` | Cancel a pending invitation |
| `GET` | `/api/workspaces` | List owned and shared workspaces |
| `POST` | `/api/workspaces` | Create a workspace (maximum two per account) |
| `PATCH` | `/api/workspaces/:id` | Rename an owned workspace |
| `DELETE` | `/api/workspaces/:id` | Delete an owned workspace; when it contains workflows, include `moveToWorkspaceId` in the JSON body to move them safely |
| `PATCH` | `/api/workspaces/:id/workflows/status` | Set every workflow in a workspace to `Active` or `Paused` |
| `GET` | `/api/workspaces/:id` | Get an accessible workspace |
| `POST` | `/api/workflows` | Create a workflow in the `workspaceId` included in its body |
| `POST` | `/api/workflows/test-action` | Test one email, call, AI, HTTP, condition, delay, or table action without a full workflow run; results appear in node-test history |
| `GET` | `/api/workflows?workspaceId=...` | List workflows in one accessible workspace; omit the parameter to list all accessible workflows |
| `GET` | `/api/workflows/:id/history` | List the 100 latest action outcomes for an accessible workflow |
| `POST` | `/api/workflows/:id/duplicate` | Copy a workflow into an owned workspace as a paused, unscheduled draft |
| `PATCH` | `/api/workflows/:id/workspace` | Move an owned workflow to another owned workspace using `{ "workspaceId": "..." }` |
| `GET` | `/api/workflows/calls/ready` | List queued phone actions for the companion |
| `POST` | `/api/workflows/calls/:runId/opened` | Acknowledge that the companion handed a queued call to Windows |
| `GET` | `/api/workflows/:id` | Get one workflow |
| `PUT` | `/api/workflows/:id` | Update a workflow |
| `DELETE` | `/api/workflows/:id` | Delete a workflow |
| `POST` | `/api/webhooks/:id/:token` | Trigger an active webhook workflow with a JSON payload |
| `POST` | `/api/agent/chat` | Ask the authenticated Workflow Assistant to answer questions or use its workspace tools |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/personal/credentials...` | Manage registered integration credentials; secret values are returned masked |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/personal/variables...` | Manage reusable variables and secret variables |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/personal/tables...` | Manage data tables and rows |
| `GET`, `DELETE` | `/api/personal/executions` | Read or clear individual-step test history |
| `GET`, `POST` | `/api/personal/autofix...` | Find failed workflows, request an AI diagnosis, and apply a reviewed fix |

Collaboration invitations are delivered by email and appear in the recipient's in-app Notifications inbox after they sign in (or create an account with the invited email). The recipient explicitly accepts or rejects. A rejected invite cannot be resent by that account owner for seven days unless the recipient unblocks the sender in Notifications. Unblocking clears the cooldown but does not send another invitation.

Example body with separate email and scheduled call actions:

```json
{
  "name": "Submit weekly report",
  "description": "Prepare and send the team report.",
  "status": "Active",
  "triggerAt": "2026-12-10T10:00:00.000Z",
  "actions": [
    {
      "type": "email",
      "recipientEmail": "you@example.com",
      "subject": "Weekly report is due",
      "message": "Please prepare the weekly report."
    },
    {
      "type": "call",
      "recipientPhone": "+14155552671"
    }
  ]
}
```

The React frontend is in the sibling `FrontEnd/` folder. Start it in a second terminal using `npm install` and `npm run dev`; its setup notes are in `FrontEnd/README.md`.

# Workflow Assistant

The authenticated `POST /api/agent/chat` endpoint can list workflows the user can access, read recent run history, and save drafts in the user's own selected workspace. It cannot activate workflows or execute email/call actions. Drafts are always stored with `Paused` status for the user to review.

The backend supports OpenRouter, the official OpenAI API, and OpenAI-compatible services such as KodeKey. Set provider credentials in `BackEnd/.env` (never in the React `.env`):

```env
AGENT_PROVIDER=openrouter
OPENROUTER_API_KEY=your_openrouter_key
AGENT_BASE_URL=https://openrouter.ai/api/v1
AGENT_MODEL=openrouter/free
OPENAI_AGENTS_DISABLE_TRACING=1
```

The `openrouter/free` router selects an available free model that supports the request's required features, including tools where available; free models can be rate-limited or change availability. You can instead set `AGENT_MODEL` to an OpenRouter model ID that supports tool calling. Restart the backend after changing `.env`. The OpenAI provider remains available by setting `AGENT_PROVIDER=openai`, `OPENAI_API_KEY`, and optionally `OPENAI_AGENT_MODEL`.

For KodeKey or another OpenAI-compatible service, use `AGENT_PROVIDER=openai-compatible`, put its API key in `AGENT_API_KEY`, its OpenAI-compatible `/v1` URL in `AGENT_BASE_URL`, and its exact model ID in `AGENT_MODEL`. KodeKey's documented base URL is `https://api.ai.kodekloud.com/v1`. The older value `AGENT_PROVIDER=kodekloud` is also accepted as an alias. The model must support tool calling for the Workflow Assistant. Restart the backend after editing `.env`.

## Local regression tests

From BackEnd, run `npm test`. From the project root, run `npm --prefix BackEnd test`.

The Node test runner covers simulation, condition evaluation, variable rendering, typed values, table and spreadsheet validation, and recipient previews. Database reads in the data tests use test doubles. These tests do not send messages or contact AI providers. Live integrations and browser behavior require separate checks.

## Local voice and LiveKit calls

The Workflow Assistant microphone records a short clip and sends it to the local voice gateway through the authenticated backend. Stop recording to insert editable text. Read reply aloud uses local TTS. No browser cloud speech API is required.

1. Start the separate local voice project using its README. In its .env.local set GATEWAY=1 and AUTOFLOW_AGENT_NAME=autoflow-voice. Its Python environment, model downloads and hardware requirements still apply.
2. In BackEnd/.env set LOCAL_VOICE_GATEWAY_URL=http://127.0.0.1:8080/v1 (adjust WEB_PORT if changed). Restart the backend.
3. Open Workflow Assistant on localhost, grant microphone access, record and stop. Review the text before sending. Use Read reply aloud to test TTS.

The Phone Call node dispatches a named LiveKit worker with instructions, greeting and optional voice. Set LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET and LIVEKIT_AGENT_NAME to match the running voice stack. Outbound dialing additionally requires LIVEKIT_SIP_TRUNK_ID and a working SIP provider. Without a trunk, execution fails before dialing. A dispatch is not proof that the recipient answered.

Self-hosted browser voice can run locally without a paid API, subject to hardware and model terms. Public telephone numbers and outbound carrier service may cost money. No free telephone service is provisioned here. Leave the trunk blank to avoid outbound charges. The voice project's browser interface can be used for local conversations; its app runs separately.

LiveKit dispatch and local speech have not been verified against a running voice stack. Backend tests mock dispatch and never dial.
