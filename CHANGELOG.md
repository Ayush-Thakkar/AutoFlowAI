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