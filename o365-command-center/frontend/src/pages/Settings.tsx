import Navbar from '../components/Navbar.js';
import { useRef, useState } from 'react';
import { apiService } from '../services/ApiService.js';
import RulesEditor from '../components/RulesEditor.js';
import ScoringEditor from '../components/ScoringEditor.js';
import SyncSettingsEditor from '../components/SyncSettingsEditor.js';
import VipEditor from '../components/VipEditor.js';

export default function Settings() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function exportData() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const exported = await apiService.exportData();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'o365-command-center-export.json';
      link.click();
      URL.revokeObjectURL(url);
      setMessage(
        'Portable data export downloaded. Keep it private; it contains sensitive settings.',
      );
    } catch {
      setError('Could not export local data.');
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const payload: unknown = JSON.parse(await file.text());
      if (
        !window.confirm(
          'Import portable settings and dismissals? VIPs merge by pattern, rules are replaced, and dismissals are bound to their source mailbox.',
        )
      )
        return;
      await apiService.importData(payload);
      setMessage('Portable data imported. Existing sync may now rebuild the mailbox cache.');
    } catch {
      setError('Import failed. Check the selected JSON file and ensure no sync is running.');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function purgeData() {
    if (
      !window.confirm(
        'Purge local data? This deletes the local database, sign-in cache, sessions, logs, and cached AI results. Mailbox contents in Outlook are untouched.',
      )
    )
      return;
    if (!window.confirm('This cannot be undone. Continue with local purge?')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await apiService.purgeData();
      setMessage(
        result.data.warnings.length
          ? `Local data purged with warnings: ${result.data.warnings.join('; ')}`
          : 'Local data purged. Sign in again to rebuild the cache.',
      );
      window.location.assign('/auth/login');
    } catch {
      setError('Purge did not complete. Review local storage and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mail-page">
      <Navbar />
      <section className="mail-content">
        <div className="mail-heading">
          <div>
            <p className="eyebrow">LOCAL CONFIGURATION</p>
            <h1>Settings</h1>
          </div>
          <p className="read-only-note">
            Changes stay in this local cache; nothing is written to Outlook.
          </p>
        </div>
        <div className="settings-grid">
          <VipEditor />
          <RulesEditor />
          <ScoringEditor />
          <SyncSettingsEditor />
          <section
            className="panel settings-editor settings-data"
            aria-labelledby="settings-data-heading"
          >
            <h2 id="settings-data-heading">Data</h2>
            <p className="analytics-note">
              Export or restore portable settings. Mailbox cache and sign-in state are not included.
            </p>
            <div className="settings-actions">
              <button type="button" disabled={busy} onClick={() => void exportData()}>
                Export JSON
              </button>
              <button
                type="button"
                className="settings-secondary"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                Import JSON
              </button>
              <input
                ref={fileInput}
                className="settings-file-input"
                type="file"
                accept="application/json,.json"
                aria-label="Choose export JSON file"
                disabled={busy}
                onChange={(event) => void importFile(event.target.files?.[0])}
              />
              <button
                type="button"
                className="settings-danger"
                disabled={busy}
                onClick={() => void purgeData()}
              >
                Purge local data
              </button>
            </div>
            <p className="waiting-help">
              Purge deletes local data only. It never deletes, changes, or moves mailbox messages in
              Outlook.
            </p>
            {message && (
              <p role="status" className="settings-data-message">
                {message}
              </p>
            )}
            {error && (
              <p role="alert" className="error-snackbar">
                {error}
              </p>
            )}
          </section>
        </div>
      </section>
    </main>
  );
}
