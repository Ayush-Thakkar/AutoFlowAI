# AutoFlow AI frontend

React and Vite dashboard for creating, listing, searching, filtering, editing, and deleting workflows. Each workflow can include separate email and phone-call actions, and the selected light or dark theme is saved in the browser.

Schedule a workflow and add email actions, call actions, or both. Email delivery requires SMTP settings. For automatic opening of due calls on Windows, install the optional companion in `../CallCompanion/`. The companion opens the `tel:` handler; Phone Link or the device may still ask for call confirmation, and carrier charges may apply.

## Setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`. The default API URL is `http://localhost:5000/api`.
3. Start the backend and MongoDB by following `../BackEnd/README.md`.
4. Run `npm run dev` and open the Vite URL printed in the terminal.

Use `npm run build` to create a production build and `npm run lint` to check the frontend source.
