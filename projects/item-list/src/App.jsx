import { useEffect, useMemo, useRef, useState } from 'react';

const STORAGE_KEY = 'zj_minimal_items_v1';
const THEME_KEY = 'zj_minimal_theme';
const VISITOR_KEY = 'zj_visitor_client';
const API_ORIGIN = window.location.hostname.endsWith('.github.io')
  ? 'https://zhou-junyi-personal-site.netlify.app'
  : '';

const CATEGORIES = ['衣物', '数码', '书籍', '家居', '文具', '其他'];
const STATUSES = ['常用', '备用', '保养中', '闲置', '已送出'];
const EMPTY_FORM = {
  name: '',
  category: '衣物',
  purchasedAt: '',
  price: '',
  status: '常用',
  notes: '',
};

function createUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getVisitorId() {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (/^[a-f0-9-]{36}$/i.test(existing || '')) return existing;
    const id = createUuid();
    localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return createUuid();
  }
}

function normalizeItems(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === 'object' && typeof item.name === 'string')
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id : createUuid(),
      name: item.name.trim().slice(0, 40),
      category: CATEGORIES.includes(item.category) ? item.category : '其他',
      purchasedAt: /^\d{4}-\d{2}-\d{2}$/.test(item.purchasedAt || '') ? item.purchasedAt : '',
      price: Number.isFinite(Number(item.price)) && Number(item.price) >= 0 ? Number(item.price) : '',
      status: STATUSES.includes(item.status) ? item.status : '常用',
      notes: typeof item.notes === 'string' ? item.notes.trim().slice(0, 180) : '',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    }));
}

function loadLocalItems() {
  try {
    return normalizeItems(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'));
  } catch {
    return [];
  }
}

function initialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Fall back to the system preference.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function formatDate(value) {
  if (!value) return '未填写';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '未填写';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
  }).format(date);
}

function formatPrice(value) {
  if (value === '' || value == null) return '未填写';
  return `¥${Number(value).toLocaleString('zh-CN', {
    minimumFractionDigits: Number.isInteger(Number(value)) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function App() {
  const [items, setItems] = useState(loadLocalItems);
  const [filter, setFilter] = useState('全部');
  const [theme, setTheme] = useState(initialTheme);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sync, setSync] = useState({ state: 'connecting', text: '正在连接云端…' });
  const visitorIdRef = useRef(getVisitorId());
  const syncTimerRef = useRef(null);
  const lastSnapshotRef = useRef('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const themeColor = document.getElementById('themeColor');
    if (themeColor) themeColor.content = theme === 'dark' ? '#1b1f1c' : '#f3f2ed';
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Theme persistence is optional.
    }
  }, [theme]);

  const saveSnapshot = (nextItems) => {
    const payload = JSON.stringify({ data: { items: nextItems } });
    if (payload === lastSnapshotRef.current) {
      setSync({ state: 'ok', text: '云端已同步' });
      return;
    }
    clearTimeout(syncTimerRef.current);
    setSync({ state: 'syncing', text: '正在同步…' });
    syncTimerRef.current = window.setTimeout(async () => {
      try {
        const response = await fetch(`${API_ORIGIN}/api/portfolio/items`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Visitor-Id': visitorIdRef.current,
          },
          body: payload,
        });
        if (!response.ok) throw new Error('sync failed');
        lastSnapshotRef.current = payload;
        setSync({ state: 'ok', text: '云端已同步' });
      } catch {
        setSync({ state: 'offline', text: '仅保存在本机' });
      }
    }, 320);
  };

  useEffect(() => {
    let cancelled = false;
    const connect = async () => {
      try {
        const response = await fetch(`${API_ORIGIN}/api/portfolio/items`, {
          headers: { 'X-Visitor-Id': visitorIdRef.current },
        });
        if (!response.ok) throw new Error('offline');
        const remote = await response.json();
        if (cancelled) return;

        const localItems = loadLocalItems();
        const remoteItems = normalizeItems(remote.data?.items);
        if (localItems.length === 0 && remoteItems.length > 0) {
          setItems(remoteItems);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(remoteItems));
          setSync({ state: 'ok', text: '已从云端恢复' });
          return;
        }
        if (localItems.length > 0) {
          saveSnapshot(localItems);
        } else {
          setSync({ state: 'ok', text: '云端已连接' });
        }
      } catch {
        if (!cancelled) setSync({ state: 'offline', text: '仅保存在本机' });
      }
    };
    connect();
    return () => {
      cancelled = true;
      clearTimeout(syncTimerRef.current);
    };
  }, []);

  const updateForm = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (error) setError('');
    if (notice) setNotice('');
  };

  const commitItems = (nextItems) => {
    setItems(nextItems);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextItems));
    } catch {
      setSync({ state: 'offline', text: '本地存储不可用' });
      return;
    }
    saveSnapshot(nextItems);
  };

  const addItem = (event) => {
    event.preventDefault();
    const name = form.name.trim();
    if (!name) {
      setError('请填写物品名称。');
      return;
    }
    if (form.price !== '' && (!Number.isFinite(Number(form.price)) || Number(form.price) < 0)) {
      setError('价格应为不小于 0 的数字，也可以留空。');
      return;
    }

    const item = {
      id: createUuid(),
      name,
      category: form.category,
      purchasedAt: form.purchasedAt,
      price: form.price === '' ? '' : Number(form.price),
      status: form.status,
      notes: form.notes.trim(),
      createdAt: new Date().toISOString(),
    };
    const nextItems = [item, ...items];
    commitItems(nextItems);
    setForm({ ...EMPTY_FORM, category: form.category, status: form.status });
    setError('');
    setNotice(`已添加「${name}」`);
  };

  const removeItem = (item) => {
    if (!window.confirm(`从清单中移除「${item.name}」？`)) return;
    const nextItems = items.filter((entry) => entry.id !== item.id);
    commitItems(nextItems);
    setNotice(`已移除「${item.name}」`);
  };

  const filteredItems = useMemo(
    () => (filter === '全部' ? items : items.filter((item) => item.category === filter)),
    [items, filter],
  );
  const activeCount = items.filter((item) => item.status === '常用').length;
  const usedCategories = new Set(items.map((item) => item.category)).size;

  return (
    <div className="page-shell">
      <header className="site-header">
        <a className="quiet-link" href="../">← 返回个人网站</a>
        <nav className="header-nav" aria-label="作品集导航">
          <a className="quiet-link" href="../portfolio/">我的衣柜</a>
          <button
            className="theme-toggle"
            type="button"
            onClick={() => setTheme((current) => (current === 'light' ? 'dark' : 'light'))}
            aria-label={`切换到${theme === 'light' ? '深色' : '浅色'}模式`}
          >
            {theme === 'light' ? '深色' : '浅色'}
          </button>
        </nav>
      </header>

      <main>
        <section className="intro">
          <div>
            <p className="eyebrow">PERSONAL OBJECT INDEX / 2026</p>
            <h1>手边</h1>
            <p className="intro-copy">
              记录真正留在生活里的东西。少一点展示，多一点清楚。
            </p>
          </div>
          <div className="summary" aria-label="清单统计">
            <div><strong>{items.length}</strong><span>件物品</span></div>
            <div><strong>{activeCount}</strong><span>常用</span></div>
            <div><strong>{usedCategories}</strong><span>个分类</span></div>
          </div>
        </section>

        <div className="workspace">
          <section className="panel form-panel" aria-labelledby="add-title">
            <div className="panel-heading">
              <div>
                <p className="section-index">01 / ADD</p>
                <h2 id="add-title">添加物品</h2>
              </div>
              <span className={`sync-state sync-${sync.state}`} role="status" aria-live="polite">
                <i aria-hidden="true"></i>{sync.text}
              </span>
            </div>

            <form onSubmit={addItem}>
              <label className="field field-wide">
                <span>名称</span>
                <input
                  value={form.name}
                  onChange={(event) => updateForm('name', event.target.value)}
                  maxLength={40}
                  placeholder="例如：阅读灯"
                  autoComplete="off"
                />
              </label>

              <div className="field-grid">
                <label className="field">
                  <span>分类</span>
                  <select
                    value={form.category}
                    onChange={(event) => updateForm('category', event.target.value)}
                  >
                    {CATEGORIES.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>状态</span>
                  <select
                    value={form.status}
                    onChange={(event) => updateForm('status', event.target.value)}
                  >
                    {STATUSES.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>购入时间</span>
                  <input
                    type="date"
                    value={form.purchasedAt}
                    onChange={(event) => updateForm('purchasedAt', event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>价格（元）</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={form.price}
                    onChange={(event) => updateForm('price', event.target.value)}
                    placeholder="可留空"
                  />
                </label>
              </div>

              <label className="field field-wide">
                <span>备注</span>
                <textarea
                  value={form.notes}
                  onChange={(event) => updateForm('notes', event.target.value)}
                  maxLength={180}
                  rows={3}
                  placeholder="用途、来源或保养提醒"
                />
              </label>

              <div className="form-footer">
                <p className={error ? 'form-message is-error' : 'form-message'} role="status" aria-live="polite">
                  {error || notice || '数据保存在当前浏览器，并同步到个人作品集后端。'}
                </p>
                <button className="primary-button" type="submit">添加到清单</button>
              </div>
            </form>
          </section>

          <section className="panel list-panel" aria-labelledby="list-title">
            <div className="panel-heading list-heading">
              <div>
                <p className="section-index">02 / INDEX</p>
                <h2 id="list-title">物品清单</h2>
              </div>
              <span className="result-count">{filteredItems.length} 条</span>
            </div>

            <div className="filters" aria-label="按分类筛选">
              {['全部', ...CATEGORIES].map((category) => (
                <button
                  key={category}
                  type="button"
                  className={filter === category ? 'filter-button is-active' : 'filter-button'}
                  onClick={() => setFilter(category)}
                  aria-pressed={filter === category}
                >
                  {category}
                </button>
              ))}
            </div>

            {filteredItems.length === 0 ? (
              <div className="empty-state">
                <span aria-hidden="true">□</span>
                <h3>{items.length === 0 ? '清单还是空的' : '这个分类下暂时没有物品'}</h3>
                <p>
                  {items.length === 0
                    ? '从左侧添加第一件物品，名称是唯一必填项。'
                    : '换一个分类，或添加一件属于这个分类的物品。'}
                </p>
              </div>
            ) : (
              <ol className="item-list">
                {filteredItems.map((item) => (
                  <li className="item-row" key={item.id}>
                    <div className="item-copy">
                      <div className="item-title-line">
                        <h3>{item.name}</h3>
                        <span className="category-tag">{item.category}</span>
                      </div>
                      <p>{item.notes || '暂无备注'}</p>
                    </div>
                    <dl className="item-meta">
                      <div><dt>状态</dt><dd>{item.status}</dd></div>
                      <div><dt>购入</dt><dd>{formatDate(item.purchasedAt)}</dd></div>
                      <div><dt>价格</dt><dd>{formatPrice(item.price)}</dd></div>
                    </dl>
                    <button
                      className="remove-button"
                      type="button"
                      onClick={() => removeItem(item)}
                      aria-label={`移除 ${item.name}`}
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <footer className="site-footer">
          <span>手边 · 个人物品清单</span>
          <span>LOCAL FIRST / CLOUD SYNC</span>
        </footer>
      </main>
    </div>
  );
}
