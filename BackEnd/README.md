# AutoFlow AI backend

An Express and MongoDB API for workflow CRUD and scheduled actions. Email actions are sent by the backend; call actions become ready at their scheduled time for the optional Windows call companion to open on the user's PC.

## MVC structure

- `models/Workflow.js` defines the MongoDB workflow record.
- `controllers/workflowController.js` handles request validation and CRUD operations.
- `routes/workflowRoutes.js` maps API paths to controller functions.
- `services/emailService.js` sends reminder emails through SMTP.
- `jobs/workflowReminderJob.js` checks for due actions, sends email actions, and marks call actions ready for the Windows companion.
- `server.js` connects to MongoDB, mounts routes, and starts the reminder job.

## Requirements and setup

You need Node.js and MongoDB (local or Atlas). SMTP settings are optional and are required only for email actions.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` to your local MongoDB URL or Atlas connection string.
4. To enable email actions, fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASS`. `EMAIL_FROM` is optional and defaults to `SMTP_USER`.
5. Start the API with `npm run dev`. It listens at `http://localhost:5000`.

The scheduler checks every minute by default. Set `EMAIL_CHECK_INTERVAL_MS` to change the interval (minimum 5 seconds). The process must remain running for scheduled actions to be processed. At the scheduled time, email actions are sent and call actions are marked `Ready`. The optional Windows companion polls this API and opens the PC's default `tel:` handler for each ready call. The server does not initiate or pay for calls. Editing the schedule or action settings makes it eligible to run again.

## Workflow fields

- `name`: required, up to 100 characters.
- `description`: optional, up to 500 characters.
- `status`: `Active` or `Paused`, defaults to `Active`.
- `triggerAt`: date/time when workflow actions should run.
- `actions`: an array of independent `email` or `call` actions. Email actions have a recipient, subject, and message. Call actions have an international-format phone number. They become ready at the scheduled time and are opened by the local Windows companion through a `tel:` link.
- `notificationEmail` and `emailSentAt`: retained for compatibility with older workflow records.

Only Active workflows run scheduled actions. Paused workflows wait until activated. Email and call actions can be added independently to the same workflow. The companion must be installed and running on the PC that should open the call app. The user may still need to confirm the call, and their carrier plan may charge for it.

## API routes

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/workflows` | Create a workflow |
| `GET` | `/api/workflows` | List workflows |
| `GET` | `/api/workflows/:id` | Get one workflow |
| `PUT` | `/api/workflows/:id` | Update a workflow |
| `DELETE` | `/api/workflows/:id` | Delete a workflow |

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
