import type { MessageRow } from '../services/ApiService.js';

export default function PriorityCard({ message }: { message: MessageRow }) {
  return (
    <article className="priority-card">
      <div className="priority-card-score">
        <span className={`priority-score ${message.tier ?? 'unscored'}`}>
          {message.score ?? '—'}
        </span>
      </div>
      <div className="priority-card-copy">
        <strong>{message.subject || '(no subject)'}</strong>
        <span>
          {message.fromName} ·{' '}
          {message.receivedAt
            ? new Date(message.receivedAt).toLocaleDateString()
            : 'Date unavailable'}
        </span>
      </div>
      {message.webLink ? (
        <a href={message.webLink} target="_blank" rel="noopener noreferrer">
          Open in Outlook
        </a>
      ) : null}
    </article>
  );
}
