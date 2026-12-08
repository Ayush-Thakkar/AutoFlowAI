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