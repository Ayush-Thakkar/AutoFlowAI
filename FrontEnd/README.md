# AutoFlow AI frontend

React and Vite app with a public landing page, account signup/login, a private workflow dashboard, collaboration, and a saved five-theme appearance setting. Workflows support AI, HTTP, condition, delay, single/bulk data-table rows, workspace-scoped stored values, email, and phone-call steps, with manual, scheduled, and webhook triggers.

The builder has three stages: **Editor** designs a workflow, **Evaluator** tests an individual step, and **Executioner** runs a saved workflow and shows its run history. A Personal Hub manages registered credentials, variables, data tables, step-test history, and Autofix. Email delivery requires SMTP settings. For automatic opening of due calls on Windows, install the optional companion in `../CallCompanion/`. The companion opens the `tel:` handler; Phone Link or the device may still ask for call confirmation, and carrier charges may apply.

## Setup

1. Install dependencies with `npm install`.
2. In PowerShell, copy the example only if you do not already have a local `.env`:

   ```powershell
   if (!(Test-Path .env)) { Copy-Item .env.example .env } else { Write-Host ".env already exists; keeping it." }
   ```

   The default API URL is `http://localhost:5000/api`.
3. Configure and start the backend and MongoDB by following `../BackEnd/README.md`.
4. Run `npm run dev` and open the Vite URL printed in the terminal.

The landing page is the first screen, including when a previous session is available. Visitors can open sign-in or signup from there. After authentication, the app opens the account's private workflows. The backend must have `FRONTEND_ORIGIN` set to the frontend's exact origin so the browser can use the HTTP-only session cookie.

Use `npm run build` to create a production build and `npm run lint` to check the frontend source.
