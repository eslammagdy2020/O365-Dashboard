import { useEffect, useState } from 'react';
import { apiService, type VipEntry } from '../services/ApiService.js';

const emptyVip: VipEntry = { pattern: '', kind: 'address', label: '', group_name: '' };

export default function VipEditor() {
  const [entries, setEntries] = useState<VipEntry[]>([]);
  const [draft, setDraft] = useState<VipEntry>(emptyVip);
  const [editing, setEditing] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      setEntries((await apiService.getVipEntries()).data);
    } catch {
      setError('VIP entries could not be loaded.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const save = async () => {
    setError('');
    if (!draft.pattern.trim() || draft.pattern.trim().length > 320) {
      setError('Pattern must contain 1–320 characters.');
      return;
    }
    setSaving(true);
    try {
      const entry = {
        ...draft,
        pattern: draft.pattern.trim(),
        label: draft.label?.trim() || undefined,
        group_name: draft.group_name?.trim() || undefined,
      };
      const result = editing
        ? await apiService.updateVipEntry(editing, entry)
        : await apiService.addVipEntry(entry);
      setEntries(result.data);
      setDraft(emptyVip);
      setEditing(null);
    } catch {
      setError('VIP entry could not be saved. Check that the pattern is unique and valid.');
    } finally {
      setSaving(false);
    }
  };
  const remove = async (pattern: string) => {
    setError('');
    setSaving(true);
    try {
      setEntries((await apiService.deleteVipEntry(pattern)).data);
    } catch {
      setError('VIP entry could not be deleted.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="panel settings-editor" aria-labelledby="vip-heading">
      <h2 id="vip-heading">VIPs and groups</h2>
      {loading ? (
        <p role="status">Loading VIPs…</p>
      ) : (
        <ul className="settings-list">
          {entries.map((entry) => (
            <li key={entry.pattern}>
              <span>
                <strong>{entry.pattern}</strong>
                <small>
                  {entry.kind}
                  {entry.group_name ? ` · ${entry.group_name}` : ''}
                  {entry.label ? ` · ${entry.label}` : ''}
                </small>
              </span>
              <button
                type="button"
                className="settings-secondary"
                onClick={() => {
                  setDraft(entry);
                  setEditing(entry.pattern);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="settings-danger"
                disabled={saving}
                onClick={() => void remove(entry.pattern)}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="settings-form-row">
        <label>
          Pattern
          <input
            aria-label="VIP pattern"
            value={draft.pattern}
            maxLength={320}
            onChange={(event) => setDraft({ ...draft, pattern: event.target.value })}
          />
        </label>
        <label>
          Kind
          <select
            aria-label="VIP kind"
            value={draft.kind}
            onChange={(event) =>
              setDraft({ ...draft, kind: event.target.value as VipEntry['kind'] })
            }
          >
            <option value="address">Address</option>
            <option value="domain">Domain</option>
          </select>
        </label>
        <label>
          Label
          <input
            aria-label="VIP label"
            value={draft.label ?? ''}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
          />
        </label>
        <label>
          Group
          <input
            aria-label="VIP group"
            value={draft.group_name ?? ''}
            onChange={(event) => setDraft({ ...draft, group_name: event.target.value })}
          />
        </label>
        <button type="button" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : editing ? 'Update VIP' : 'Add VIP'}
        </button>
        {editing ? (
          <button
            className="settings-secondary"
            type="button"
            onClick={() => {
              setEditing(null);
              setDraft(emptyVip);
            }}
          >
            Cancel edit
          </button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="error-snackbar">
          {error}
        </p>
      ) : null}
    </section>
  );
}
