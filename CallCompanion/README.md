# AutoFlowAI Windows Call Companion

This local Windows helper watches the AutoFlowAI API for due call actions. When the backend marks an active call action `Ready`, it opens `tel:+...` through the Windows protocol handler. Set Microsoft Phone Link as the default handler for `TEL` links if you want Phone Link to open.

The companion does not place calls itself or bypass Windows/Phone Link confirmation. It only launches the handler. Your phone may still ask you to confirm the call, and your carrier may charge for it.

## Setup

1. Start MongoDB and the AutoFlowAI backend. The companion defaults to `http://127.0.0.1:5000/api`, so it is intended for a backend running on this same computer.
2. In Windows Settings, set Phone Link as the default app for the `TEL` protocol. Complete Phone Link setup and call permissions on your phone and PC.
3. Open PowerShell in this folder and run:

   ```powershell
   .\Install-Call-Companion.ps1
   ```

   This adds a hidden startup shortcut for your Windows account and starts the watcher now. Windows may show a security confirmation the first time it opens an external `tel:` link.
4. Create an Active workflow with an international-format call number and a future run time. Leave this PC signed in, awake, connected to the network, and keep the backend running. The companion checks every 10 seconds; the backend checks due actions once per minute by default.

The companion remembers each opened workflow/action/time combination in `%LOCALAPPDATA%\AutoFlowAI\CallCompanion\opened-calls.json`, so it will not reopen the same scheduled call after restarting. Its activity log is at `%LOCALAPPDATA%\AutoFlowAI\CallCompanion\companion.log`.

## Stop or remove

To remove the startup shortcut and stop the helper, run:

```powershell
.\Uninstall-Call-Companion.ps1
```

The API currently has no user authentication. Keep it local and do not point this helper at a public/shared API: it would act on every due call action visible through that API. Add authentication and per-user workflow filtering before using it with a public deployment.
