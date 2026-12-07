import { useEffect, useState } from 'react';
import { apiService, type ScoringSettings } from '../services/ApiService.js';

export default function ScoringEditor() {
  const [value, setValue] = useState<ScoringSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void apiService
      .getScoringSettings()
      .then(({ data }) => {
        if (active) setValue(data);
      })
      .catch(() => {
        if (active) setError('Scoring settings could not be loaded.');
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
      Object.values(value.weights).some((weight) => !Number.isInteger(weight)) ||
      [...value.keywords.urgency, ...value.keywords.approval].some((word) => !word.trim())
    ) {
      setError('Weights must be whole numbers and keywords cannot be blank.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      setValue((await apiService.saveScoringSettings(value)).data);
    } catch {
      setError('Scoring settings were rejected. Review weights and keywords.');
    } finally {
      setSaving(false);
    }
  };
  const restore = async () => {
    setSaving(true);
    setError('');
    try {
      setValue((await apiService.restoreScoringSettings()).data);
    } catch {
      setError('Default scoring could not be restored.');
    } finally {
      setSaving(false);
    }
  };
  if (loading)
    return (
      <section className="panel settings-editor">
        <h2>Scoring</h2>
        <p role="status">Loading scoring settings…</p>
      </section>
    );
  if (!value)
    return (
      <section className="panel settings-editor">
        <h2>Scoring</h2>
        <p role="alert">{error}</p>
      </section>
    );
  return (
    <section className="panel settings-editor" aria-labelledby="scoring-heading">
      <h2 id="scoring-heading">Scoring weights and keywords</h2>
      <fieldset>
        <legend>Integer weights</legend>
        <div className="settings-form-grid">
          {Object.entries(value.weights).map(([key, weight]) => (
            <label key={key}>
              {key}
              <input
                aria-label={`Scoring weight ${key}`}
                type="number"
                step="1"
                value={weight}
                onChange={(event) =>
                  setValue({
                    ...value,
                    weights: { ...value.weights, [key]: Number(event.target.value) },
                  })
                }
              />
            </label>
          ))}
        </div>
      </fieldset>
      {(['urgency', 'approval'] as const).map((family) => (
        <label className="settings-wide-label" key={family}>
          {family} keywords
          <input
            aria-label={`${family} keywords`}
            value={value.keywords[family].join(', ')}
            onChange={(event) =>
              setValue({
                ...value,
                keywords: {
                  ...value.keywords,
                  [family]: event.target.value
                    .split(',')
                    .map((word) => word.trim())
                    .filter(Boolean),
                },
              })
            }
          />
        </label>
      ))}
      <div className="settings-actions">
        <button type="button" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save scoring'}
        </button>
        <button
          type="button"
          className="settings-secondary"
          disabled={saving}
          onClick={() => void restore()}
        >
          Restore defaults
        </button>
      </div>
      {error ? (
        <p role="alert" className="error-snackbar">
          {error}
        </p>
      ) : null}
    </section>
  );
}
