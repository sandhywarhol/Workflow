# Installation & Operations Guide — Creative Workflow (macOS)

## 1. System Requirements

- **Operating System:** macOS (Apple Silicon `arm64`)
- **Storage:** ~500 MB free disk space for application bundle and local IndexedDB data
- **Network:** Optional (local-first; internet connection required only when using live Gemini API features)

## 2. Installation (Internal Release Candidate)

1. Obtain the verified macOS application bundle:
   `build-mac/Creative-Workflow-1.0.0-rc1-arm64.app`
2. For isolated testing, launch the bundle with a dedicated `--user-data-dir` path so existing production data is untouched:
   ```bash
   "/path/to/Creative-Workflow-1.0.0-rc1-arm64.app/Contents/MacOS/Creative Workflow" \
     --user-data-dir="$HOME/CreativeWorkflowRCData"
   ```
3. *(Production installation requires explicit release approval and a full pre-deployment backup of `/Applications/Creative Workflow.app` and `userData`.)*

## 3. First Launch

- Because the internal RC is **ad-hoc signed** (not notarized), macOS Gatekeeper may require explicit local confirmation on first launch via **System Settings → Privacy & Security** or right-click → **Open**.
- On first launch with a fresh `userData` directory, Creative Workflow initializes local IndexedDB storage automatically.
- To enable live Gemini 2.5 Flash reasoning, enter your Gemini API key in **Settings → AI Configuration** (stored locally in your userData; never committed to the repository).

## 4. Application Data Location

Default production macOS `userData` path:
```
~/Library/Application Support/Creative Workflow/
```
All projects, workflow configurations, Company Knowledge, Company Dossiers, logos, and attachments are stored locally in Electron IndexedDB under this directory.

## 5. Backup & Recovery Procedure

### Recommended Backup Frequency
- **Before every application upgrade:** Mandatory full backup.
- **Routine operations:** Weekly backup (or daily during active campaign planning).

### Creating a Backup
1. Quit Creative Workflow completely (`Cmd + Q`).
2. Copy the entire `userData` directory to a timestamped backup folder (e.g. `~/CreativeWorkflowBackups/backup-YYYYMMDD-HHMMSS/`):
   ```bash
   cp -a "$HOME/Library/Application Support/Creative Workflow" \
     "$HOME/CreativeWorkflowBackups/backup-$(date +%Y%m%d-%H%M%S)"
   ```
3. You may also export project state snapshots from the application's built-in backup/export controls.

### Restoring from a Backup
1. Quit Creative Workflow completely (`Cmd + Q`).
2. Move the current `userData` folder aside (do not delete until verified).
3. Copy your verified backup directory back to `~/Library/Application Support/Creative Workflow`.
4. Relaunch Creative Workflow and verify your projects, approval history, and Company Knowledge records.

## 6. Uninstallation

1. Quit Creative Workflow completely (`Cmd + Q`).
2. Move the `.app` bundle to Trash.
3. *(Optional — removes all local data permanently)* Archive or remove `~/Library/Application Support/Creative Workflow`.
