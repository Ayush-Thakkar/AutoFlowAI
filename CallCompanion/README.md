# AutoFlowAI Windows Call Companion

This local Windows helper watches the AutoFlowAI API's ready-call queue. When an active call run is ready, it opens `tel:+...` through the Windows protocol handler and acknowledges the handoff to the backend. If several calls become due in one poll, the companion launches their links one at a time with an 8-second gap so Windows has time to hand each link to the app. Set Microsoft Phone Link as the default handler for `TEL` links if you want Phone Link to open.

The companion does not place calls itself or bypass Windows/Phone Link confirmation. It only launches the handler. Phone Link may reuse its own window for successive links; it does not provide a documented way for AutoFlowAI to force multiple independent call tabs. Your phone may still ask you to confirm the call, and your carrier may charge for it.

## Setup

1. Create your AutoFlowAI account and start MongoDB and the backend. The companion defaults to `http://127.0.0.1:5000/api`, so it is intended for a backend running on this same computer.
2. In Windows Settings, set Phone Link as the default app for the `TEL` protocol. Complete Phone Link setup and call permissions on your phone and PC.
3. Open PowerShell in this folder and run:

   ```powershell
   .\Install-Call-Companion.ps1
   ```

   If needed, the installer first prompts for the AutoFlowAI email and password the companion should use. It stores them encrypted for your Windows account using DPAPI, then adds a hidden startup shortcut and starts the watcher. Windows may show a security confirmation the first time it opens an external `tel:` link.
4. Create an Active workflow with an international-format call number and a future run time. Leave this PC signed in, awake, connected to the network, and keep the backend running. The companion signs in as your account and sees only your workflows. It checks every 10 seconds; the backend checks due actions once per minute by default.

The companion polls the backend's ready-call queue, opens each `tel:` link, and acknowledges the handoff so recurring workflows can safely schedule their next occurrence. It remembers opened run IDs in `%LOCALAPPDATA%\AutoFlowAI\CallCompanion\opened-calls.json`, so it will not reopen the same scheduled call after restarting. Its activity log is at `%LOCALAPPDATA%\AutoFlowAI\CallCompanion\companion.log`.

## Stop or remove

To remove the startup shortcut, stop the helper, and delete the companion's saved login, run:

```powershell
.\Uninstall-Call-Companion.ps1
```

The helper stores its login encrypted for the current Windows user. If you change your AutoFlowAI password, remove and reinstall the companion so it can save the updated login.
