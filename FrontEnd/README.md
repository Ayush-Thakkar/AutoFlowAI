# AutoFlow AI frontend

React and Vite app with account signup/login and a private workflow dashboard. Each signed-in account sees only its own workflows. Workflows can contain separate email and phone-call actions, and the selected light or dark theme is saved in the browser.

Schedule a workflow and add email actions, call actions, or both. Email delivery requires SMTP settings. For automatic opening of due calls on Windows, install the optional companion in `../CallCompanion/`. The companion opens the `tel:` handler; Phone Link or the device may still ask for call confirmation, and carrier charges may apply.

## Setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`. The default API URL is `http://localhost:5000/api`.
3. Configure and start the backend and MongoDB by following `../BackEnd/README.md`.
4. Run `npm run dev` and open the Vite URL printed in the terminal.

New visitors land on signup. They can switch to sign in from the same page. After signup or login, the app opens the account's private workflow list. The backend must have `FRONTEND_ORIGIN` set to the frontend's exact origin so the browser can use the HTTP-only session cookie.

Use `npm run build` to create a production build and `npm run lint` to check the frontend source.
