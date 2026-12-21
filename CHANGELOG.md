# Changelog

## 2026-12-07 — Accounts, settings, and collaboration

### Account and workflow access
- Added user signup and login.
- Workflows are associated with their owner account.
- Users can edit and delete their own workflows.

### Workflow collaboration
- Added email invitations and an in-app Notifications inbox.
- Recipients can accept or reject invitations from the inbox.
- Members can view shared workflows; admins can edit workflows and manage access.
- Rejected invitations cannot be resent by the same owner for seven days.
- Invitations expire after seven days. A recipient must use the email address the invitation was sent to.

### Other app behavior
- Added a notification bell and pending-invitation count.
- Added dark theme styling for the new settings and invitation views.
- Email invitations use the configured SMTP settings.
- Phone-call actions are handled by the Windows companion, which opens the local phone app.

### Configuration and verification
- MongoDB and the backend API must be running for account and workflow features.
- SMTP must be configured to send invitation emails.
- The invitation changes were not build- or test-verified.

## 2026-12-08 — Workspace and workflow management

### Workspace management
- Added options to rename and delete workspaces.
- Workflows are moved to another workspace before a non-empty workspace is deleted.
- Added controls to pause or resume all workflows in a workspace.
- Added the ability to move individual workflows between owned workspaces.

### Workflow scheduling and history
- Added daily, weekly, and monthly schedules using the browser's timezone.
- Added run history for email results and phone-call handoffs.
- Added workflow duplication. Copies start paused and unscheduled for review.
- Replaced the browser's workflow-delete prompt with a styled confirmation dialog.
- Adjusted workflow row spacing and added a menu for secondary actions.

### Backend and companion
- Added execution-history storage and APIs for history, duplication, and workspace actions.
- Updated the Windows companion to fetch queued calls and acknowledge when it opens the phone link.
- Restart the companion to use the updated call queue; its credentials do not need to be set up again.

### Configuration and verification
- MongoDB and the backend must be running for these features.
- These changes were not build- or test-verified.

## 2026-12-09 Addition of Workflow tools and tested simple agent
- Added a Workflow Assistant page to help answer questions about accessible workflows and recent run history.
- Added the OpenAI Agents SDK and Zod dependencies.
- Added the authenticated POST /api/agent/chat backend endpoint.
- Added tools for listing accessible workflows, reading their recent run history, and saving workflow drafts.
### Safety and access
- Workflow drafts are saved as Paused and can be reviewed in the workflow editor.
- The assistant cannot activate workflows or trigger email and call actions.
- Draft creation is limited to workspaces owned by the signed-in user.
- Added a limit of 10 assistant messages per user per minute.
- Kept the assistant chat in browser memory and cleared it when switching workspaces or accounts.
### Setup
- Added OPENAI_API_KEY and OPENAI_AGENT_MODEL to BackEnd/.env.example.
- Documented assistant setup in BackEnd/README.md.
- The assistant requires an OpenAI API key in the backend .env file. API usage is billed separately from a ChatGPT subscription.
### Verification
- git diff --check completed without whitespace issues.
- Tests and app startup were not run.

## 2026-12-10 — Database configuration and assistant input fix

### MongoDB and sign-in troubleshooting
- Matched the backend MongoDB database name in `BackEnd/.env` to the existing `AutoFlow_AI` database to avoid the case mismatch error with `autoflow_ai`.
- Updated `BackEnd/.env.example` to use the same database name for future setup.
- Identified that the reported MongoDB exception came from the signup endpoint; the app initially opens on the signup form, so returning users need to switch to Sign in.
- Confirmed that changing `AUTH_SECRET` invalidates old sessions but does not change stored passwords.

### Workflow Assistant
- Fixed agent conversation history formatting to pass typed text content arrays expected by the OpenAI Agents SDK, addressing `item.content.map is not a function`.

### Verification
- Configuration and SDK input shape were inspected; the app and automated tests were not run.

### Settings and account menu
- Added separate Settings, Help, and Log out dialogs.
- Settings includes Profile, Security and Data, Users (Allowed partners), and Notifications sections.
- Added profile name editing, password changes, and JSON data export.
- Added a confirmation step before logging out.

## 2026-12-11 — AI Assistant configuration

### AI provider configuration
- Added the AI provider configuration fields to `BackEnd/.env.example`:
  - `OPENAI_API_KEY` for authenticating requests to the AI provider.
  - `OPENAI_AGENT_MODEL` for choosing the model used by the Workflow Assistant.
- Updated `BackEnd/README.md` with instructions for configuring the AI provider in the backend environment.
- Kept the AI credentials in the backend configuration, where the assistant API request is handled.

### Workflow Assistant integration
- Connected the frontend Workflow Assistant to the authenticated `POST /api/agent/chat` endpoint.
- Added frontend handling for assistant replies returned by the backend.
- Added handling for workflow drafts returned by the assistant so they can appear in the workflow list for review.

### Setup notes
- Configure the AI provider values in `BackEnd/.env`.
- Restart the backend after changing its environment configuration.
- AI requests require a valid provider API key; having a ChatGPT subscription does not provide an API key.

### Verification
- Configuration and frontend-to-backend integration were updated.
- Automated tests and a full application run were not recorded for this work.


## 2026-12-14 — AI actions and workflow canvas

### AI providers and workflow actions
- Added OpenAI and OpenRouter provider support for the Workflow Assistant and AI workflow actions.
- Added AI workflow modes for summarizing text, extracting action items, classifying input, and following a custom prompt.
- Added configurable prompts and input text to AI workflow steps.
- Allowed AI steps to use outputs from earlier steps, including HTTP responses and trigger payloads.
- Made AI output available to later workflow steps through `{{ai_output}}`.
- Recorded step execution status, output, and errors in workflow history.

### Workflow execution and canvas
- Added the ability to run a saved workflow manually from the dashboard.
- Added the workflow canvas for arranging a workflow’s trigger and action nodes.
- Added graph utilities to convert between the canvas arrangement and the workflow’s ordered action list.
- Updated the frontend dependencies and styles to support the visual canvas.
- Updated the backend environment example and setup documentation with AI provider configuration guidance.

### Verification
- Record the specific provider configurations and workflow scenarios tested, along with the build or lint results, if available.

## 2026-12-15 — Canvas, assistant, and appearance updates

### Workflow canvas
- Added an expanded builder page with the workflow step palette on the left and the canvas filling the remaining space.
- Kept Email, Call, Delay, AI, HTTP Request, and Condition steps available in the palette.
- Routed pinch gestures to canvas zoom and prevented them from zooming the browser window.
- Increased pinch zoom sensitivity on trackpads and touchscreens.

### Workflow Assistant
- Rendered assistant replies with formatted headings, bold text, lists, and inline code.
- Enter now sends a message; Shift+Enter inserts a new line.
- Updated the assistant’s response guidance to favor concise, readable formatting.

### Appearance
- Added Coffee, Olive, and Orange themes alongside Light and Dark.
- Applied the new themes to the app and landing page.
- Kept the selected theme saved between sessions and moved theme selection to Settings → Appearance.
- Removed the API connection indicator and theme toggle from the top bar.

### Verification
- `git diff --check` completed without whitespace errors.
- The app and automated tests were not run.

## 2026-12-16 — Workflow evaluation and execution hardening

### Workflow builder and testing
- Kept the landing page as the initial screen, including when a saved session is restored; users explicitly open their workspace from there.
- Added Editor, Evaluator, and Executioner stages to the workflow builder.
- Added independent single-step tests for email, phone handoff, AI, HTTP, conditions, delays, and data tables, with test results recorded separately from full workflow history.
- Data Table append tests now preview the row without changing stored table data.

### Workflow execution and assistant consistency
- Rendered reusable variables in email and phone recipients and condition match values during full runs, matching step-test behavior.
- Updated assistant-driven workflow edits to reset changed schedule/action execution state and cancel queued calls, consistent with normal workflow edits.
- Recorded downstream steps as `Skipped` when a condition stops a run, and prevented completed one-time schedules from being processed repeatedly by the scheduler.
- Applied the Personal Hub's data-table limits to assistant table creation and row appends.
- Tightened assistant guidance so it distinguishes tool-confirmed operations from assumptions and does not claim live external information without access.
- Required a run time whenever a workflow uses a scheduled trigger.
- Converted AI Markdown emphasis in email bodies to escaped HTML formatting while retaining a plain-text alternative.

### Documentation
- Updated the project, backend, and frontend READMEs to cover current triggers, workflow steps, Personal Hub, and builder stages.
- Documented the optional stable `CREDENTIALS_KEY` setting and its impact on existing encrypted credentials.

### Appearance
- Updated the Olive theme palette to deeper olive, sage, and muted gold tones, with matching landing button and call-to-action colors.
- Fixed Coffee theme search and filter controls where the generic input background created dark strips behind text.
- Extended Coffee theme styling across the app, settings, profile menu, workflow editor, assistant, templates, Personal panels, and landing page to replace bright white surfaces and text with Coffee palette colors.
- Kept Olive, Orange, Light, and Dark theme styles isolated so the Coffee and Olive refinements do not affect other themes.

### Verification
- `npm run lint` passed with only the pre-existing `App.jsx` hook dependency warning.
- `npm run build` passed.
- Visually verified Coffee theme styling on the landing page, workflows, templates, assistant, Personal, workflow editor, profile menu, and settings screens.
- Automated tests and app build were not run.

## 2026-12-17 — Workflow canvas and data consistency fixes

### Workflow canvas
- Preserved all workflow nodes and connections when saving instead of silently truncating large canvases.
- Restricted connections to a sequential flow and added backend validation to reject branches, loops, and invalid connections, matching the current workflow execution model.

### Agent memory and table data
- Scoped default Agent memory to the current chat session so separate chats do not share conversation history.
- Made `{{table.slug}}` use the latest 50 rows, consistent with the Data Table read step.

### Workspace deletion
- Moved workspace stored values before moving workflows so a failed workflow move can be safely retried without losing those values.

### Verification
- Automated tests and database-backed workspace recovery were not run.

### AI Agent workflow action
- Added an `agent` workflow action to the canvas palette and form builder.
- Added configurable model override, instructions, input, tools, memory, output format, and maximum turns.
- Added runtime tools for HTTP requests, Data Table read/append, and Stored Value get/set/delete.
- Added optional buffer memory scoped by owner, workspace, workflow, and memory key, with a 30-day expiry.
- Disabled memory persistence during isolated step tests.
- Exposed agent results to later steps through `{{agent_output}}` and `{{last_output}}`.
- Added `agent_output` as a condition source.
- Recorded agent tool traces in execution history and displayed them in run results, chat replies, history, and step tests.

### Optional triggers and chat workflows
- Made workflow triggers optional; new blank workflows start without a trigger.
- Added add/remove support for the standard Trigger and the new On Chat Message Received trigger.
- Limited each workflow to one trigger and restored manual mode when the trigger is removed.
- Added `POST /api/workflows/:id/chat` with authentication, workflow access checks, active-status validation, and chat session context.
- Added a workflow chat dialog and chat execution history labels.
- Added `{{trigger.message}}` and `{{trigger.sessionId}}` support for chat-triggered workflows.
- Kept trigger-free workflows runnable through manual Run now.

### Workflow integration
- Updated templates, workflow duplication, Workflow Assistant schemas, autofix handling, and backend validation for Agent steps and chat triggers.
- Added frontend and backend validation for Agent configuration and chat-triggered workflows.
- Added theme-safe styling for Agent nodes, trigger palette items, chat dialogs, and tool traces.

### Verification
- Frontend lint and production build passed.
- Backend syntax checks passed on modified files.
- Scripted graph serialization, agent runtime, tool-loop, JSON validation, and API smoke tests passed.
- UI styling was not visually tested.

## 18/12/2026 — Agent, workflow testing, voice calling, and Personal Hub

### AI Agent workflow node
- Reviewed the Agent node’s configuration and execution path.
- Improved how its model, instructions, input, tools, memory, output format, and turn limit are validated and used.
- Improved error handling and made Agent outputs available to later workflow steps.
- Updated the Agent node’s settings and results display in the workflow editor.

### Workflow action testing
- Tested HTTP Request, webhooks, Delay, Condition, and Data Table actions.
- Checked that webhook payloads and HTTP responses can be used by later steps.
- Checked condition outcomes, delay behavior, and Data Table reads and writes.
- Fixed issues found during testing and confirmed the affected execution results appear in history.

### Voice calling
- Evaluated options for adding voice-agent calling to AutoFlowAI.
- Configured the selected voice-calling service and connected it to the workflow system.
- Added or updated the calling controls and status feedback in the UI.
- Documented the required configuration and any user confirmation needed to place a call.

### UI and Personal Hub
- Refined the landing page, dashboard, workflow list, and editor for a more consistent experience.
- Reviewed the Personal Hub’s credentials, variables, data tables, execution history, and Autofix sections.
- Improved the Personal Hub’s labels and guidance to clarify what each section stores and how it is used.

### Verification
- Record the specific Agent and workflow actions tested, the voice-calling setup checked, and whether frontend lint/build or other checks passed.