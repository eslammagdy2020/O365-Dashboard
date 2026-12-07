import type { MessageRow } from '../services/ApiService.js';

export default function ActionQueue({ items }: { items: MessageRow[] }) {
  if (!items.length) return <p className="empty-state">Nothing needs attention right now.</p>;
  return (
    <ol className="action-queue">
      {items.slice(0, 10).map((message) => (
        <li key={message.id}>
          <span className={`priority-score ${message.tier ?? 'unscored'}`}>
            {message.score ?? '—'}
          </span>
          <span>
            <strong>{message.subject || '(no subject)'}</strong>
            <small>{message.fromName}</small>
          </span>
          {message.webLink ? (
            <a href={message.webLink} target="_blank" rel="noopener noreferrer">
              Open in Outlook
            </a>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
