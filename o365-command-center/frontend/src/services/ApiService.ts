export type MessageRow = {
  id: string;
  conversationId: string;
  folderId: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  receivedAt: string;
  isRead: boolean;
  importance: 'low' | 'normal' | 'high';
  hasAttachments: boolean;
  flagStatus: 'notFlagged' | 'flagged' | 'complete';
  categories: string[];
  autoCategories: string[];
  baseScore: number | null;
  score: number | null;
  tier: 'critical' | 'high' | 'medium' | 'low' | null;
  bodyPreview: string;
  webLink: string;
  verification?: 'verified' | 'unverified';
  breakdown?: Array<{ factor: string; points: number }> | null;
};

export type MessageDetail = MessageRow & {
  breakdown: Array<{ factor: string; points: number }> | null;
  bodyHtml: string;
};

export type MessageList = {
  items: MessageRow[];
  total: number;
  offset: number;
  limit: number;
};

export type SyncStatus = {
  phase: string;
  folder: string | null;
  counts: Record<string, number>;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  warnings: string[];
};

export type DashboardSummary = {
  counts: {
    unread: number;
    priority: number;
    flagged: number;
    waiting: number;
    vip: number;
    unread48: number;
    attachments: number;
    today: number;
  };
  actionQueue: MessageRow[];
  topPriority: MessageRow[];
  dailyVolume: Array<{ date: string; count: number }>;
};

export type MailFolder = { id: string; displayName?: string; wellKnown: string | null };

export type AnalyticsRange = { from: string; to: string; timezone: string };
export type AnalyticsVolume = { date: string; count: number };
export type AnalyticsSender = { sender: string; count: number; unreadCount: number };
export type AnalyticsCategory = { category: string; manual: number; automatic: number };
export type AnalyticsResponseTime = {
  weekly: Array<{
    week: string;
    count: number;
    medianHours: number | null;
    p90Hours: number | null;
  }>;
  buckets: { under1h: number; from1to4h: number; from4to24h: number; over24h: number };
  coverage: { isPartial: boolean; availableFrom: string | null; note: string | null };
  unit: 'calendar-hours';
};
export type AnalyticsPriority = {
  date: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
};
export type AnalyticsGroup = {
  group: string;
  classification: 'internal' | 'external' | 'unclassified';
  count: number;
  unreadCount: number;
};
export type AnalyticsData<T> = { data: T; range: AnalyticsRange };

export type VipEntry = {
  pattern: string;
  kind: 'address' | 'domain';
  label?: string | null;
  group_name?: string | null;
};
export type RuleCondition =
  | { type: 'senderIsVip'; group?: string }
  | { type: 'senderMatches'; kind: 'address' | 'domain'; value: string }
  | { type: 'textContains'; keywords: string[] }
  | { type: 'unreadOlderThanHours'; hours: number }
  | { type: 'hasAttachments' | 'toMeDirectly'; value: boolean }
  | { type: 'importance'; value: 'low' | 'normal' | 'high' }
  | { type: 'folder'; value: string };
export type RuleAction =
  | { type: 'addCategory'; category: string }
  | { type: 'setMinScore'; score: number }
  | { type: 'addScoreBonus'; points: number };
export type EditableRule = {
  id: number;
  name: string;
  enabled: boolean;
  conditions: RuleCondition[];
  actions: RuleAction[];
};
export type ScoringSettings = {
  weights: Record<string, number>;
  keywords: { urgency: string[]; approval: string[] };
};
export type SyncSettings = {
  syncWindowDays: number;
  syncIntervalSeconds: number;
  folders: string[];
  timezone: string;
  businessHours: { start: string; end: string };
};

export type PortableExport = {
  version: 1;
  exportedAt: string;
  data: {
    vips: Array<{
      pattern: string;
      kind: 'address' | 'domain';
      label: string | null;
      groupName: string | null;
    }>;
    rules: Array<EditableRule & { position: number }>;
    dismissals: Array<{
      conversationId: string;
      dismissedAt: string | null;
      lastMessageId: string | null;
    }>;
    settings: {
      sync?: Pick<SyncSettings, 'syncWindowDays' | 'syncIntervalSeconds' | 'folders'>;
      timezone?: string;
      businessHours?: { start: string; end: string };
      scoring?: ScoringSettings;
    };
  };
};

function localMutation(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'occ' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    if (response.status === 401) window.location.assign('/auth/login');
    throw new Error('Unable to reach the local mailbox cache');
  }
  return (await response.json()) as T;
}

export const apiService = {
  exportData(): Promise<PortableExport> {
    return request('/api/data/export');
  },
  importData(payload: unknown): Promise<{ data: { imported: boolean } }> {
    return request('/api/data/import', localMutation('POST', payload));
  },
  purgeData(): Promise<{ data: { purged: boolean; authenticated: false; warnings: string[] } }> {
    return request('/api/data/purge', localMutation('POST', { confirmed: true }));
  },
  getVipEntries(): Promise<{ data: VipEntry[] }> {
    return request('/api/vip');
  },
  addVipEntry(entry: VipEntry): Promise<{ data: VipEntry[] }> {
    return request('/api/vip', localMutation('POST', entry));
  },
  updateVipEntry(pattern: string, entry: VipEntry): Promise<{ data: VipEntry[] }> {
    return request(`/api/vip/${encodeURIComponent(pattern)}`, localMutation('PUT', entry));
  },
  deleteVipEntry(pattern: string): Promise<{ data: VipEntry[] }> {
    return request(`/api/vip/${encodeURIComponent(pattern)}`, localMutation('DELETE'));
  },
  getRules(): Promise<{ data: EditableRule[] }> {
    return request('/api/rules');
  },
  saveRules(rules: EditableRule[]): Promise<{ data: EditableRule[] }> {
    return request('/api/rules', localMutation('PUT', rules));
  },
  previewRules(rules: EditableRule[]): Promise<{
    data: {
      matchCounts: Record<string, number>;
      sample: Array<{ messageId: string; matchedRuleIds: number[]; categories: string[] }>;
    };
  }> {
    return request('/api/rules/preview', localMutation('POST', { rules, sampleLimit: 10 }));
  },
  getScoringSettings(): Promise<{ data: ScoringSettings }> {
    return request('/api/settings/scoring');
  },
  saveScoringSettings(scoring: ScoringSettings): Promise<{ data: ScoringSettings }> {
    return request('/api/settings/scoring', localMutation('PUT', scoring));
  },
  restoreScoringSettings(): Promise<{ data: ScoringSettings }> {
    return request('/api/settings/scoring', localMutation('DELETE'));
  },
  getSettings(): Promise<{ data: SyncSettings }> {
    return request('/api/settings');
  },
  saveSettings(settings: SyncSettings): Promise<{ data: SyncSettings }> {
    return request('/api/settings', localMutation('PUT', settings));
  },
  getAnalytics<T>(chart: string, range: { from: string; to: string }): Promise<AnalyticsData<T>> {
    const query = new URLSearchParams(range);
    return request<AnalyticsData<T>>(
      `/api/analytics/${encodeURIComponent(chart)}?${query.toString()}`,
    );
  },

  listMessages(params: {
    offset: number;
    limit: number;
    sort?: string;
    order?: string;
    view?: string;
    q?: string;
    category?: string;
    minScore?: number;
    folder?: string;
  }): Promise<MessageList> {
    const query = new URLSearchParams({
      view: params.view ?? 'inbox',
      offset: String(params.offset),
      limit: String(params.limit),
      sort: params.sort ?? 'receivedAt',
      order: params.order ?? 'desc',
      q: params.q ?? '',
    });
    if (params.category) query.set('category', params.category);
    if (params.minScore !== undefined) query.set('minScore', String(params.minScore));
    if (params.folder) query.set('folder', params.folder);
    return request<MessageList>(`/api/messages?${query.toString()}`);
  },

  getDashboardSummary(): Promise<{ data: DashboardSummary }> {
    return request<{ data: DashboardSummary }>('/api/dashboard/summary');
  },

  getFolders(): Promise<{ data: MailFolder[] }> {
    return request<{ data: MailFolder[] }>('/api/folders');
  },

  dismissWaiting(conversationId: string, messageId: string): Promise<void> {
    return fetch(`/api/conversations/${encodeURIComponent(conversationId)}/waiting-dismissal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'occ' },
      body: JSON.stringify({ messageId }),
    }).then((response) => {
      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? 'This conversation changed. The waiting list was refreshed.'
            : response.status === 404
              ? 'This conversation is no longer available. The waiting list was refreshed.'
              : 'Could not dismiss this waiting conversation.',
        );
      }
    });
  },

  getMessage(id: string): Promise<{ data: MessageDetail }> {
    return request<{ data: MessageDetail }>(`/api/messages/${encodeURIComponent(id)}`);
  },

  getSyncStatus(): Promise<{ data: SyncStatus }> {
    return request<{ data: SyncStatus }>('/api/sync/status');
  },

  runSync(): Promise<{ data: SyncStatus }> {
    return request<{ data: SyncStatus }>('/api/sync/run', {
      method: 'POST',
      headers: { 'X-Requested-With': 'occ' },
    });
  },

  async signOut(): Promise<void> {
    const response = await fetch('/auth/logout', {
      method: 'POST',
      headers: { 'X-Requested-With': 'occ' },
    });
    if (!response.ok) throw new Error('Unable to sign out');
    window.location.assign('/auth/login');
  },
};
