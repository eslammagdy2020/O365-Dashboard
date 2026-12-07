import { useEffect, useState } from 'react';
import {
  apiService,
  type EditableRule,
  type RuleAction,
  type RuleCondition,
} from '../services/ApiService.js';

const initialRule: EditableRule = {
  id: 0,
  name: 'New rule',
  enabled: true,
  conditions: [{ type: 'textContains', keywords: ['urgent'] }],
  actions: [{ type: 'addCategory', category: 'Action Required' }],
};
const categories = [
  'Action Required',
  'Waiting For Response',
  'Urgent',
  'Finance',
  'HR',
  'IT',
  'Management',
  'Customer',
  'Vendor',
  'Personal',
  'Archive',
];

function conditionLabel(condition: RuleCondition): string {
  if (condition.type === 'textContains') return condition.keywords.join(', ');
  if (condition.type === 'senderIsVip') return condition.group ?? '';
  if (condition.type === 'senderMatches') return condition.value;
  if ('value' in condition) return String(condition.value);
  return String(condition.hours);
}
function actionLabel(action: RuleAction): string {
  if (action.type === 'addCategory') return action.category;
  return String(action.type === 'setMinScore' ? action.score : action.points);
}
function nextRuleId(rules: readonly EditableRule[]): number {
  return Math.max(0, ...rules.map(({ id }) => id)) + 1;
}
function parseCondition(type: string, value: string): RuleCondition {
  switch (type) {
    case 'senderIsVip':
      return { type, ...(value ? { group: value } : {}) };
    case 'senderMatches':
      return { type, kind: 'address', value };
    case 'textContains':
      return {
        type,
        keywords: value
          .split(',')
          .map((word) => word.trim())
          .filter(Boolean),
      };
    case 'unreadOlderThanHours':
      return { type, hours: Number(value) };
    case 'hasAttachments':
    case 'toMeDirectly':
      return { type, value: value === 'true' };
    case 'importance':
      return { type, value: value as 'low' | 'normal' | 'high' };
    default:
      return { type: 'folder', value };
  }
}
function defaultCondition(type: string): RuleCondition {
  switch (type) {
    case 'senderIsVip':
      return { type };
    case 'senderMatches':
      return { type, kind: 'address', value: 'person@example.test' };
    case 'textContains':
      return { type, keywords: ['urgent'] };
    case 'unreadOlderThanHours':
      return { type, hours: 48 };
    case 'hasAttachments':
    case 'toMeDirectly':
      return { type, value: true };
    case 'importance':
      return { type, value: 'normal' };
    default:
      return { type: 'folder', value: 'inbox' };
  }
}
function parseAction(type: string, value: string): RuleAction {
  if (type === 'addCategory') return { type, category: value };
  if (type === 'setMinScore') return { type, score: Number(value) };
  return { type: 'addScoreBonus', points: Number(value) };
}

export default function RulesEditor() {
  const [rules, setRules] = useState<EditableRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{
    matchCounts: Record<string, number>;
    sample: Array<{ messageId: string; matchedRuleIds: number[]; categories: string[] }>;
  } | null>(null);
  useEffect(() => {
    let active = true;
    void apiService
      .getRules()
      .then(({ data }) => {
        if (active) setRules(data);
      })
      .catch(() => {
        if (active) setError('Rules could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const updateRule = (index: number, rule: EditableRule) =>
    setRules(rules.map((item, itemIndex) => (itemIndex === index ? rule : item)));
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      setRules((await apiService.saveRules(rules)).data);
    } catch {
      setError('Rules were rejected. Check names, conditions, and actions.');
    } finally {
      setSaving(false);
    }
  };
  const runPreview = async () => {
    setError('');
    try {
      setPreview((await apiService.previewRules(rules)).data);
    } catch {
      setError('Rule preview could not be generated. Drafts were not saved.');
    }
  };
  if (loading)
    return (
      <section className="panel settings-editor">
        <h2>Rules</h2>
        <p role="status">Loading rules…</p>
      </section>
    );
  return (
    <section className="panel settings-editor" aria-labelledby="rules-heading">
      <h2 id="rules-heading">Local rules</h2>
      {rules.map((rule, index) => (
        <article className="rule-card" key={rule.id}>
          <div className="rule-heading">
            <label>
              Rule name
              <input
                aria-label={`Rule ${index + 1} name`}
                value={rule.name}
                onChange={(event) => updateRule(index, { ...rule, name: event.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(event) => updateRule(index, { ...rule, enabled: event.target.checked })}
              />{' '}
              Enabled
            </label>
            <button
              type="button"
              className="settings-secondary"
              disabled={index === 0}
              onClick={() => {
                const next = [...rules];
                [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                setRules(next);
              }}
            >
              Move up
            </button>
            <button
              type="button"
              className="settings-secondary"
              disabled={index === rules.length - 1}
              onClick={() => {
                const next = [...rules];
                [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
                setRules(next);
              }}
            >
              Move down
            </button>
            <button
              type="button"
              className="settings-danger"
              onClick={() => setRules(rules.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remove
            </button>
          </div>
          <div className="rule-rows">
            <strong>Conditions (all required)</strong>
            {rule.conditions.map((condition, row) => (
              <div className="settings-form-row" key={row}>
                <select
                  aria-label={`Rule ${index + 1} condition ${row + 1} type`}
                  value={condition.type}
                  onChange={(event) =>
                    updateRule(index, {
                      ...rule,
                      conditions: rule.conditions.map((item, itemIndex) =>
                        itemIndex === row ? defaultCondition(event.target.value) : item,
                      ),
                    })
                  }
                >
                  <option value="senderIsVip">Sender is VIP</option>
                  <option value="senderMatches">Sender matches</option>
                  <option value="textContains">Text contains</option>
                  <option value="unreadOlderThanHours">Unread older than hours</option>
                  <option value="hasAttachments">Has attachments</option>
                  <option value="importance">Importance</option>
                  <option value="folder">Folder</option>
                  <option value="toMeDirectly">To me directly</option>
                </select>
                {condition.type === 'hasAttachments' || condition.type === 'toMeDirectly' ? (
                  <select
                    aria-label={`Rule ${index + 1} condition ${row + 1} value`}
                    value={String(condition.value)}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        conditions: rule.conditions.map((item, itemIndex) =>
                          itemIndex === row
                            ? { ...condition, value: event.target.value === 'true' }
                            : item,
                        ),
                      })
                    }
                  >
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : condition.type === 'importance' ? (
                  <select
                    aria-label={`Rule ${index + 1} condition ${row + 1} value`}
                    value={condition.value}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        conditions: rule.conditions.map((item, itemIndex) =>
                          itemIndex === row
                            ? {
                                ...condition,
                                value: event.target.value as 'low' | 'normal' | 'high',
                              }
                            : item,
                        ),
                      })
                    }
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                  </select>
                ) : condition.type === 'senderMatches' ? (
                  <>
                    <select
                      aria-label={`Rule ${index + 1} condition ${row + 1} match kind`}
                      value={condition.kind}
                      onChange={(event) =>
                        updateRule(index, {
                          ...rule,
                          conditions: rule.conditions.map((item, itemIndex) =>
                            itemIndex === row
                              ? { ...condition, kind: event.target.value as 'address' | 'domain' }
                              : item,
                          ),
                        })
                      }
                    >
                      <option value="address">Address</option>
                      <option value="domain">Domain</option>
                    </select>
                    <input
                      aria-label={`Rule ${index + 1} condition ${row + 1} value`}
                      value={condition.value}
                      onChange={(event) =>
                        updateRule(index, {
                          ...rule,
                          conditions: rule.conditions.map((item, itemIndex) =>
                            itemIndex === row ? { ...condition, value: event.target.value } : item,
                          ),
                        })
                      }
                    />
                  </>
                ) : condition.type === 'unreadOlderThanHours' ? (
                  <input
                    aria-label={`Rule ${index + 1} condition ${row + 1} value`}
                    type="number"
                    min={1}
                    max={8760}
                    step={1}
                    value={condition.hours}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        conditions: rule.conditions.map((item, itemIndex) =>
                          itemIndex === row
                            ? { ...condition, hours: Number(event.target.value) }
                            : item,
                        ),
                      })
                    }
                  />
                ) : (
                  <input
                    aria-label={`Rule ${index + 1} condition ${row + 1} value`}
                    value={conditionLabel(condition)}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        conditions: rule.conditions.map((item, itemIndex) =>
                          itemIndex === row ? parseCondition(item.type, event.target.value) : item,
                        ),
                      })
                    }
                  />
                )}
                <button
                  type="button"
                  className="settings-danger"
                  disabled={rule.conditions.length <= 1}
                  onClick={() =>
                    updateRule(index, {
                      ...rule,
                      conditions: rule.conditions.filter((_, itemIndex) => itemIndex !== row),
                    })
                  }
                >
                  Remove condition
                </button>
              </div>
            ))}
            <button
              type="button"
              className="settings-secondary"
              onClick={() =>
                updateRule(index, {
                  ...rule,
                  conditions: [...rule.conditions, defaultCondition('textContains')],
                })
              }
            >
              Add condition
            </button>
          </div>
          <div className="rule-rows">
            <strong>Actions</strong>
            {rule.actions.map((action, row) => (
              <div className="settings-form-row" key={row}>
                <select
                  aria-label={`Rule ${index + 1} action ${row + 1} type`}
                  value={action.type}
                  onChange={(event) =>
                    updateRule(index, {
                      ...rule,
                      actions: rule.actions.map((item, itemIndex) =>
                        itemIndex === row
                          ? parseAction(event.target.value, actionLabel(item))
                          : item,
                      ),
                    })
                  }
                >
                  <option value="addCategory">Add category</option>
                  <option value="setMinScore">Set minimum score</option>
                  <option value="addScoreBonus">Add score bonus</option>
                </select>
                {action.type === 'addCategory' ? (
                  <select
                    aria-label={`Rule ${index + 1} action ${row + 1} value`}
                    value={action.category}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        actions: rule.actions.map((item, itemIndex) =>
                          itemIndex === row
                            ? { type: 'addCategory', category: event.target.value }
                            : item,
                        ),
                      })
                    }
                  >
                    {categories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    aria-label={`Rule ${index + 1} action ${row + 1} value`}
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={action.type === 'setMinScore' ? action.score : action.points}
                    onChange={(event) =>
                      updateRule(index, {
                        ...rule,
                        actions: rule.actions.map((item, itemIndex) =>
                          itemIndex === row ? parseAction(item.type, event.target.value) : item,
                        ),
                      })
                    }
                  />
                )}
                <button
                  type="button"
                  className="settings-danger"
                  disabled={rule.actions.length <= 1}
                  onClick={() =>
                    updateRule(index, {
                      ...rule,
                      actions: rule.actions.filter((_, itemIndex) => itemIndex !== row),
                    })
                  }
                >
                  Remove action
                </button>
              </div>
            ))}
            <button
              type="button"
              className="settings-secondary"
              onClick={() =>
                updateRule(index, {
                  ...rule,
                  actions: [...rule.actions, { type: 'addCategory', category: 'Action Required' }],
                })
              }
            >
              Add action
            </button>
          </div>
        </article>
      ))}
      <div className="settings-actions">
        <button
          type="button"
          className="settings-secondary"
          onClick={() =>
            setRules([
              ...rules,
              { ...initialRule, id: nextRuleId(rules), name: `New rule ${rules.length + 1}` },
            ])
          }
        >
          Add rule
        </button>
        <button type="button" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save all rules'}
        </button>
        <button type="button" className="settings-secondary" onClick={() => void runPreview()}>
          Preview drafts
        </button>
      </div>
      {preview ? (
        <div className="preview-results" aria-label="Rule preview results">
          <strong>Match counts</strong>
          <ul>
            {Object.entries(preview.matchCounts).map(([id, count]) => (
              <li key={id}>
                Rule {id}: {count}
              </li>
            ))}
          </ul>
          <strong>Sample ({preview.sample.length})</strong>
          <ul>
            {preview.sample.map((item) => (
              <li key={item.messageId}>
                {item.messageId}: {item.categories.join(', ')}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="error-snackbar">
          {error}
        </p>
      ) : null}
    </section>
  );
}
