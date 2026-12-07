import { useEffect, useState } from 'react';
import { apiService, type SyncSettings } from '../services/ApiService.js';

const folders = ['inbox', 'sentitems', 'archive', 'deleteditems'];
export default function SyncSettingsEditor() {
  const [value, setValue] = useState<SyncSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void apiService
      .getSettings()
      .then(({ data }) => {
        if (active) setValue(data);
      })
      .catch(() => {
        if (active) setError('Sync settings could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const save = async () => {
    if (
      !value ||
      !value.folders.length ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.businessHours.start) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.businessHours.end)
    ) {
      setError('Choose at least one folder and valid 24-hour business times.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      setValue((await apiService.saveSettings(value)).data);
    } catch {
      setError('Settings were rejected. Check timezone, sync values, and business hours.');
    } finally {
      setSaving(false);
    }
  };
  if (loading)
    return (
      <section className="panel settings-editor">
        <h2>Sync settings</h2>
        <p role="status">Loading sync settings…</p>
      </section>
    );
  if (!value)
    return (
      <section className="panel settings-editor">
        <h2>Sync settings</h2>
        <p role="alert">{error}</p>
      </section>
    );
  return (
    <section className="panel settings-editor" aria-labelledby="sync-settings-heading">
      <h2 id="sync-settings-heading">Sync and regional settings</h2>
      <div className="settings-form-grid">
        <label>
          Sync window
          <select
            value={value.syncWindowDays}
            onChange={(event) => setValue({ ...value, syncWindowDays: Number(event.target.value) })}
          >
            <option value={0}>All available</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={365}>365 days</option>
          </select>
        </label>
        <label>
          Interval (seconds)
          <input
            type="number"
            min={30}
            max={3600}
            step={1}
            value={value.syncIntervalSeconds}
            onChange={(event) =>
              setValue({ ...value, syncIntervalSeconds: Number(event.target.value) })
            }
          />
        </label>
        <label>
          Timezone
          <input
            aria-label="Timezone"
            value={value.timezone}
            onChange={(event) => setValue({ ...value, timezone: event.target.value })}
          />
        </label>
        <label>
          Business hours start
          <input
            type="time"
            value={value.businessHours.start}
            onChange={(event) =>
              setValue({
                ...value,
                businessHours: { ...value.businessHours, start: event.target.value },
              })
            }
          />
        </label>
        <label>
          Business hours end
          <input
            type="time"
            value={value.businessHours.end}
            onChange={(event) =>
              setValue({
                ...value,
                businessHours: { ...value.businessHours, end: event.target.value },
              })
            }
          />
        </label>
      </div>
      <fieldset>
        <legend>Folders to sync</legend>
        <div className="settings-folder-list">
          {folders.map((folder) => (
            <label key={folder}>
              <input
                type="checkbox"
                checked={value.folders.includes(folder)}
                onChange={(event) =>
                  setValue({
                    ...value,
                    folders: event.target.checked
                      ? [...value.folders, folder]
                      : value.folders.filter((item) => item !== folder),
                  })
                }
              />
              {folder}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="button" disabled={saving} onClick={() => void save()}>
        {saving ? 'Saving…' : 'Save sync settings'}
      </button>
      {error ? (
        <p role="alert" className="error-snackbar">
          {error}
        </p>
      ) : null}
    </section>
  );
}
