import { useState, useCallback, useMemo } from 'react';

// ---------------------------------------------------------------------------
// AI provider configuration — mirrors the multi-provider model used by
// DayuanJiang/next-ai-draw-io. Every provider except Anthropic speaks the
// OpenAI-compatible chat/completions format, so a single base URL + API key +
// model name is enough. The whole config lives client-side ("bring your own
// key") and is persisted to localStorage.
// ---------------------------------------------------------------------------
const PROVIDERS = {
  openai: {
    name: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'],
    keyPlaceholder: 'sk-...',
  },
  anthropic: {
    name: 'Anthropic (Claude)',
    baseURL: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
    keyPlaceholder: 'sk-ant-...',
  },
  google: {
    name: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIza...',
  },
  deepseek: {
    name: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
  },
  openrouter: {
    name: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4o', 'google/gemini-2.5-flash'],
    keyPlaceholder: 'sk-or-...',
  },
  siliconflow: {
    name: 'SiliconFlow (硅基流动)',
    baseURL: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'],
    keyPlaceholder: 'sk-...',
  },
  doubao: {
    name: 'Doubao (豆包 / 火山方舟)',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seed-1-6', 'doubao-pro-32k'],
    keyPlaceholder: '...',
  },
  qwen: {
    name: 'Qwen (通义千问)',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo'],
    keyPlaceholder: 'sk-...',
  },
  glm: {
    name: 'GLM (智谱 AI)',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-plus', 'glm-4'],
    keyPlaceholder: '...',
  },
  kimi: {
    name: 'Kimi (月之暗面)',
    baseURL: 'https://api.moonshot.cn/v1',
    models: ['kimi-latest', 'moonshot-v1-32k'],
    keyPlaceholder: 'sk-...',
  },
  ollama: {
    name: 'Ollama (本地)',
    baseURL: 'http://localhost:11434/v1',
    models: ['llama3.2', 'qwen2.5'],
    keyPlaceholder: '(可留空)',
  },
  custom: {
    name: 'OpenAI 兼容 (自定义)',
    baseURL: '',
    models: [],
    keyPlaceholder: 'sk-...',
  },
};

const PROVIDER_KEYS = Object.keys(PROVIDERS);

function defaultModel(provider) {
  return PROVIDERS[provider]?.models[0] || '';
}

async function fetchAllStars(token, username) {
  let page = 1;
  const all = [];
  while (true) {
    const headers = { Accept: 'application/vnd.github.v3+json' };
    if (token) headers['Authorization'] = 'token ' + token;
    const res = await fetch(
      'https://api.github.com/users/' + username + '/starred?per_page=100&page=' + page,
      { headers }
    );
    if (!res.ok) {
      const msg = await res.text();
      throw new Error('GitHub API ' + res.status + ': ' + msg);
    }
    const data = await res.json();
    if (!data.length) break;
    all.push(...data);
    if (data.length < 100) break;
    page++;
  }
  return all;
}

async function callLLM(system, userMsg, { apiUrl, apiKey, model, provider }) {
  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4000,
        system,
        messages: [{ role: 'user', content: userMsg }],
      }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
    const content = data.content?.[0]?.text;
    if (!content) throw new Error('API 返回了空内容，请检查模型名称是否正确');
    return content.trim();
  }
  const base = apiUrl.replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey,
    },
    body: JSON.stringify({
      model,
      max_tokens: 4000,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMsg },
      ],
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('API 返回了空内容，请检查模型名称是否正确');
  return content.trim();
}

function Tag({ label }) {
  return (
    <span style={{
      display: 'inline-block', fontSize: 10, padding: '2px 7px', borderRadius: 99,
      border: '1px solid #2a9d3a', color: '#2a9d3a', marginRight: 4, marginBottom: 4,
    }}>
      {label}
    </span>
  );
}

function RepoCard({ repo, rank, source }) {
  const isExt = source === 'external';
  const [hov, setHov] = useState(false);
  const badge =
    source === 'external' ? ' · 新发现'
    : source === 'semantic' ? ' · 语义检索'
    : ' · 已收藏';
  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        background: isExt ? 'rgba(20,80,35,0.18)' : 'rgba(0,255,70,0.04)',
        border: '1px solid ' + (hov ? '#2a9d3a' : isExt ? '#1a6a2a' : '#1a3a22'),
        borderRadius: 10, padding: '14px 18px', marginBottom: 10,
        position: 'relative', transition: 'border-color .2s',
      }}
    >
      <span style={{
        position: 'absolute', top: -10, left: 14, background: '#0d1f11',
        border: '1px solid #2a9d3a', color: '#2a9d3a', fontSize: 10,
        padding: '1px 8px', borderRadius: 99,
      }}>
        {'#' + rank + badge}
      </span>

      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <a
          href={repo.html_url}
          target="_blank"
          rel="noreferrer"
          style={{ color: '#4ade80', fontWeight: 700, fontSize: 15, fontFamily: 'monospace', textDecoration: 'none' }}
        >
          {repo.full_name}
        </a>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {repo.stargazers_count != null && (
            <span style={{ color: '#888', fontSize: 11 }}>{'⭐ ' + Number(repo.stargazers_count).toLocaleString()}</span>
          )}
          {repo.language && <Tag label={repo.language} />}
        </div>
      </div>

      {repo.description && (
        <p style={{ margin: '7px 0 8px', color: '#a8d8b0', fontSize: 13, lineHeight: 1.55 }}>
          {repo.description}
        </p>
      )}
      {(repo.topics || []).length > 0 && (
        <div style={{ marginTop: 4 }}>
          {repo.topics.slice(0, 6).map((t) => <Tag key={t} label={t} />)}
        </div>
      )}
      {repo.reason && (
        <div style={{ marginTop: 8, padding: '7px 10px', background: 'rgba(0,255,70,0.06)', borderRadius: 6, fontSize: 12, color: '#7ecf90' }}>
          {'💡 ' + repo.reason}
        </div>
      )}
    </div>
  );
}

const SYSTEM_PROMPT_STARS = [
  'You are a GitHub project recommendation assistant. The user provides a requirement and their complete GitHub Stars list (JSON).',
  'Rules:',
  '1. from_stars: select at most 5 most relevant projects ONLY from the user Stars list provided. Give reason in Chinese.',
  '2. external: use web_search to find at most 5 high-quality GitHub projects NOT in the Stars list. Give reason in Chinese.',
  '3. Return ONLY a JSON object, no extra text, no markdown fences:',
  '{"summary":"one sentence in Chinese under 50 chars",',
  '"from_stars":[{"full_name":"owner/repo","html_url":"https://github.com/owner/repo","description":"...","language":"...","stargazers_count":0,"topics":[],"reason":"Chinese reason"}],',
  '"external":[{"full_name":"owner/repo","html_url":"https://github.com/owner/repo","description":"...","language":"...","stargazers_count":0,"topics":[],"reason":"Chinese reason"}]}',
].join('\n');

const SYSTEM_PROMPT_SEMANTIC = [
  'You are a GitHub project discovery assistant. The user provides a requirement in natural language.',
  'Rules:',
  '1. Semantically understand the requirement and find at most 10 high-quality, popular GitHub projects that best match it.',
  '2. Sort the results by stargazers_count in DESCENDING order (most-starred first). Fill stargazers_count with your best estimate of the real star count.',
  '3. Give each project a short reason in Chinese explaining why it matches.',
  '4. Return ONLY a JSON object, no extra text, no markdown fences:',
  '{"summary":"one sentence in Chinese under 50 chars",',
  '"results":[{"full_name":"owner/repo","html_url":"https://github.com/owner/repo","description":"...","language":"...","stargazers_count":0,"topics":[],"reason":"Chinese reason"}]}',
].join('\n');

export default function App() {
  const [provider, setProvider]   = useState(() => localStorage.getItem('llm_provider') || 'openai');
  const [apiUrl, setApiUrl]       = useState(() => localStorage.getItem('llm_apiUrl')   || PROVIDERS.openai.baseURL);
  const [apiKey, setApiKey]       = useState(() => localStorage.getItem('llm_apiKey')   || '');
  const [apiModel, setApiModel]   = useState(() => localStorage.getItem('llm_apiModel') || '');
  const [testStatus, setTestStatus] = useState(null);
  const [testMsg, setTestMsg]       = useState('');
  const [username, setUsername] = useState(() => localStorage.getItem('gh_username') || '');
  const [token, setToken]       = useState(() => localStorage.getItem('gh_token')    || '');
  const [stars, setStars]                 = useState([]);
  const [starsLoaded, setStarsLoaded]     = useState(false);
  const [loadingStars, setLoadingStars]   = useState(false);
  const [starsError, setStarsError]       = useState('');

  // 'stars' = 从个人 Stars 中检索 ; 'semantic' = 语义检索全网并按星标排序
  const [searchMode, setSearchMode] = useState(() => localStorage.getItem('search_mode') || 'stars');

  const [query, setQuery]                       = useState('');
  const [searching, setSearching]               = useState(false);
  const [starResults, setStarResults]           = useState([]);
  const [externalResults, setExternalResults]   = useState([]);
  const [semanticResults, setSemanticResults]   = useState([]);
  const [summary, setSummary]                   = useState('');
  const [searchError, setSearchError]           = useState('');

  const providerInfo = PROVIDERS[provider] || PROVIDERS.custom;
  const isCustomUrl = provider === 'custom';

  const switchProvider = useCallback((p) => {
    setProvider(p);
    localStorage.setItem('llm_provider', p);
    const url = PROVIDERS[p]?.baseURL || '';
    setApiUrl(url);
    localStorage.setItem('llm_apiUrl', url);
    const m = defaultModel(p);
    setApiModel(m);
    localStorage.setItem('llm_apiModel', m);
    setTestStatus(null);
    setTestMsg('');
  }, []);

  const switchMode = useCallback((m) => {
    setSearchMode(m);
    localStorage.setItem('search_mode', m);
    setStarResults([]);
    setExternalResults([]);
    setSemanticResults([]);
    setSummary('');
    setSearchError('');
  }, []);

  const loadStars = useCallback(async () => {
    if (!username.trim()) return;
    setLoadingStars(true);
    setStarsError('');
    setStarsLoaded(false);
    setStars([]);
    setStarResults([]);
    setExternalResults([]);
    setSummary('');
    try {
      const data = await fetchAllStars(token.trim(), username.trim());
      setStars(data);
      setStarsLoaded(true);
    } catch (e) {
      setStarsError(e.message);
    } finally {
      setLoadingStars(false);
    }
  }, [username, token]);

  const effModel = useMemo(
    () => apiModel.trim() || defaultModel(provider) || 'gpt-4o',
    [apiModel, provider]
  );

  const testApiConnection = useCallback(async () => {
    setTestStatus('testing');
    setTestMsg('');
    try {
      if (provider === 'anthropic') {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: effModel,
            max_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error.message || 'API error');
      } else {
        // A minimal chat completion is the most portable test across all the
        // OpenAI-compatible providers (some don't expose GET /models).
        const base = apiUrl.replace(/\/+$/, '');
        const endpoint = base.endsWith('/chat/completions') ? base : base + '/chat/completions';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + apiKey,
          },
          body: JSON.stringify({
            model: effModel,
            max_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          throw new Error((data.error && data.error.message) || 'HTTP ' + res.status);
        }
      }
      setTestStatus('ok');
      setTestMsg('连接成功');
    } catch (e) {
      setTestStatus('error');
      setTestMsg(e.message || '连接失败');
    }
  }, [provider, apiUrl, apiKey, effModel]);

  const search = useCallback(async () => {
    if (!query.trim()) return;
    if (searchMode === 'stars' && !starsLoaded) return;
    setSearching(true);
    setStarResults([]);
    setExternalResults([]);
    setSemanticResults([]);
    setSummary('');
    setSearchError('');
    try {
      const llmOpts = { apiUrl: apiUrl.trim(), apiKey: apiKey.trim(), model: effModel, provider };

      if (searchMode === 'semantic') {
        const userMsg = 'Requirement: ' + query.trim();
        const raw = await callLLM(SYSTEM_PROMPT_SEMANTIC, userMsg, llmOpts);
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('AI returned unexpected format, please retry');
        const parsed = JSON.parse(match[0]);
        const list = (parsed.results || [])
          .slice()
          .sort((a, b) => (Number(b.stargazers_count) || 0) - (Number(a.stargazers_count) || 0));
        setSummary(parsed.summary || '');
        setSemanticResults(list);
      } else {
        const snapshot = stars.map((r) => ({
          full_name: r.full_name,
          html_url: r.html_url,
          description: r.description || '',
          language: r.language || '',
          topics: r.topics || [],
          stargazers_count: r.stargazers_count,
        }));

        const userMsg =
          'Requirement: ' + query.trim() +
          '\n\nStars list (' + snapshot.length + ' total, from_stars MUST only come from here):\n' +
          JSON.stringify(snapshot);

        const raw = await callLLM(SYSTEM_PROMPT_STARS, userMsg, llmOpts);
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('AI returned unexpected format, please retry');
        const parsed = JSON.parse(match[0]);
        setSummary(parsed.summary || '');
        setStarResults(parsed.from_stars || []);
        setExternalResults(parsed.external || []);
      }
    } catch (e) {
      setSearchError(e.message);
    } finally {
      setSearching(false);
    }
  }, [query, searchMode, stars, starsLoaded, apiUrl, apiKey, effModel, provider]);

  const hasResults = starResults.length > 0 || externalResults.length > 0 || semanticResults.length > 0;
  const needStars = searchMode === 'stars';
  const searchDisabled = !query.trim() || searching || !apiKey.trim() || (needStars && !starsLoaded);

  const lbl = { fontSize: 11, color: '#4a7a55', letterSpacing: 2, marginBottom: 12 };
  const inp = {
    background: '#0d1f13', border: '1px solid #1a3a22', borderRadius: 7,
    color: '#c8e6c9', padding: '9px 12px', fontSize: 13,
    fontFamily: 'Courier New, monospace', outline: 'none',
  };
  const bt = (dis) => ({
    background: dis ? '#0d1f13' : '#1a4a25',
    border: '1px solid ' + (dis ? '#1a3a22' : '#2a9d3a'),
    borderRadius: 7, color: dis ? '#3a5a45' : '#4ade80',
    padding: '9px 18px', fontSize: 13,
    cursor: dis ? 'not-allowed' : 'pointer',
    fontFamily: 'Courier New, monospace', fontWeight: 700,
    whiteSpace: 'nowrap', transition: 'all .15s',
  });
  const er = {
    marginTop: 8, color: '#f87171', fontSize: 12,
    background: 'rgba(248,113,113,0.08)', padding: '7px 12px',
    borderRadius: 6, border: '1px solid rgba(248,113,113,0.2)',
  };
  const modeBt = (active) => ({
    flex: 1, padding: '10px 12px', fontSize: 12, borderRadius: 7, cursor: 'pointer',
    fontFamily: 'Courier New, monospace', fontWeight: 700, letterSpacing: 0.5,
    border: '1px solid ' + (active ? '#2a9d3a' : '#1a3a22'),
    background: active ? '#1a4a25' : '#0d1f13',
    color: active ? '#4ade80' : '#4a7a55',
    transition: 'all .15s',
  });

  return (
    <div style={{ minHeight: '100vh', background: '#0a1510', fontFamily: 'Courier New, monospace', color: '#c8e6c9', paddingBottom: 60 }}>

      <div style={{ borderBottom: '1px solid #1a3a22', padding: '18px 28px 14px', display: 'flex', alignItems: 'center', gap: 14, background: 'linear-gradient(180deg,#0d1f13,#0a1510)' }}>
        <span style={{ fontSize: 24 }}>🔭</span>
        <div>
          <h1 style={{ margin: 0, fontSize: 17, color: '#4ade80', letterSpacing: 2, fontWeight: 900 }}>GITHUB STARS FINDER</h1>
          <p style={{ margin: '2px 0 0', fontSize: 10, color: '#4a7a55', letterSpacing: 1.5 }}>AI-POWERED · 检索你的 Stars · 发现新项目</p>
        </div>
      </div>

      <div style={{ maxWidth: 820, margin: '0 auto', padding: '28px 20px 0' }}>

        <section style={{ marginBottom: 28, padding: '14px 18px', background: 'rgba(0,255,70,0.03)', border: '1px solid #1a3a22', borderRadius: 10 }}>
          <div style={{ ...lbl, marginBottom: 10 }}>⚙ AI 设置</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 180 }}>
              <label style={{ fontSize: 10, color: '#4a7a55', letterSpacing: 1 }}>模型供应商</label>
              <select
                value={provider}
                onChange={(e) => switchProvider(e.target.value)}
                style={{ ...inp, cursor: 'pointer' }}
              >
                {PROVIDER_KEYS.map((k) => (
                  <option key={k} value={k} style={{ background: '#0d1f13' }}>{PROVIDERS[k].name}</option>
                ))}
              </select>
            </div>
            {provider !== 'anthropic' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 2, minWidth: 220 }}>
                <label style={{ fontSize: 10, color: '#4a7a55', letterSpacing: 1 }}>
                  API 地址{isCustomUrl ? '' : ' (可覆盖默认值)'}
                </label>
                <input
                  type="text"
                  placeholder="https://api.openai.com/v1"
                  value={apiUrl}
                  onChange={(e) => { setApiUrl(e.target.value); localStorage.setItem('llm_apiUrl', e.target.value); setTestStatus(null); }}
                  style={inp}
                />
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 2, minWidth: 200 }}>
              <label style={{ fontSize: 10, color: '#4a7a55', letterSpacing: 1 }}>API Key</label>
              <input
                type="password"
                placeholder={providerInfo.keyPlaceholder}
                value={apiKey}
                onChange={(e) => { setApiKey(e.target.value); localStorage.setItem('llm_apiKey', e.target.value); setTestStatus(null); }}
                style={inp}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 180 }}>
              <label style={{ fontSize: 10, color: '#4a7a55', letterSpacing: 1 }}>模型名称</label>
              <input
                type="text"
                list="model-suggestions"
                placeholder={defaultModel(provider) || 'gpt-4o'}
                value={apiModel}
                onChange={(e) => { setApiModel(e.target.value); localStorage.setItem('llm_apiModel', e.target.value); }}
                style={inp}
              />
              <datalist id="model-suggestions">
                {(providerInfo.models || []).map((m) => <option key={m} value={m} />)}
              </datalist>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
            <button
              onClick={testApiConnection}
              disabled={testStatus === 'testing' || !apiKey.trim()}
              style={bt(testStatus === 'testing' || !apiKey.trim())}
            >
              {testStatus === 'testing' ? '测试中…' : '测试连接'}
            </button>
            {testStatus === 'ok'    && <span style={{ color: '#4ade80', fontSize: 12 }}>✓ {testMsg}</span>}
            {testStatus === 'error' && <span style={{ color: '#f87171', fontSize: 12 }}>✗ {testMsg}</span>}
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: '#3a5a45' }}>
            多供应商配置参照 next-ai-draw-io：除 Anthropic 外均为 OpenAI 兼容接口。所有设置（含 Key）仅保存在本地浏览器。
          </div>
        </section>

        <section style={{ marginBottom: 28 }}>
          <div style={lbl}>检索模式</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => switchMode('stars')} style={modeBt(searchMode === 'stars')}>
              ⭐ 从我的 Stars 中检索
            </button>
            <button onClick={() => switchMode('semantic')} style={modeBt(searchMode === 'semantic')}>
              🌐 语义检索 + 按星标排序
            </button>
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: '#3a5a45' }}>
            {searchMode === 'stars'
              ? '从你已收藏的 Stars 中匹配，并额外推荐少量未收藏的新项目。需先加载 Stars。'
              : '直接按语义检索全网相关 GitHub 项目，结果按星标数从高到低排序。无需加载 Stars。'}
          </div>
        </section>

        {searchMode === 'stars' && (
          <section style={{ marginBottom: 28 }}>
            <div style={lbl}>STEP 01 · 连接 GitHub</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <input
                type="text"
                placeholder="GitHub 用户名"
                value={username}
                onChange={(e) => { setUsername(e.target.value); localStorage.setItem('gh_username', e.target.value); }}
                onKeyDown={(e) => e.key === 'Enter' && loadStars()}
                style={{ ...inp, flex: 1, minWidth: 140 }}
              />
              <input
                type="password"
                placeholder="Personal Access Token（可选）"
                value={token}
                onChange={(e) => { setToken(e.target.value); localStorage.setItem('gh_token', e.target.value); }}
                onKeyDown={(e) => e.key === 'Enter' && loadStars()}
                style={{ ...inp, flex: 2, minWidth: 200 }}
              />
              <button onClick={loadStars} disabled={loadingStars || !username.trim()} style={bt(loadingStars || !username.trim())}>
                {loadingStars ? ('加载中… ' + (stars.length > 0 ? stars.length + '个' : '')) : '加载 Stars'}
              </button>
            </div>
            {starsError && <div style={er}>{starsError}</div>}
            {starsLoaded && (
              <div style={{ marginTop: 8, fontSize: 12, color: '#4ade80' }}>
                {'✓ 成功加载 '}
                <strong>{stars.length}</strong>
                {' 个 Stars 项目'}
              </div>
            )}
            <div style={{ marginTop: 6, fontSize: 11, color: '#3a5a45' }}>
              用户名和 Token 保存在本地浏览器，仅用于调用 GitHub API。前往{' '}
              <a href="https://github.com/settings/tokens" target="_blank" rel="noreferrer" style={{ color: '#2a9d3a' }}>
                github.com/settings/tokens
              </a>{' '}
              生成（read:user 权限）。
            </div>
          </section>
        )}

        <section style={{ marginBottom: 28 }}>
          <div style={{ ...lbl, color: (needStars && !starsLoaded) ? '#2a3a2e' : '#4a7a55' }}>
            {searchMode === 'stars' ? 'STEP 02 · 描述你的需求' : 'STEP 01 · 描述你的需求'}
          </div>
          <textarea
            placeholder={
              (needStars && !starsLoaded)
                ? '请先加载 Stars'
                : '例如：我想做一个 CLI 工具批量处理图片，需要 Python 库\n或：需要一个轻量级 React 状态管理方案'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={needStars && !starsLoaded}
            rows={4}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) search(); }}
            style={{
              width: '100%', boxSizing: 'border-box',
              background: (needStars && !starsLoaded) ? '#090f0b' : '#0d1f13',
              border: '1px solid #1a3a22', borderRadius: 8,
              color: '#c8e6c9', padding: '12px 14px', fontSize: 13,
              fontFamily: 'inherit', resize: 'vertical', outline: 'none',
              opacity: (needStars && !starsLoaded) ? 0.4 : 1,
            }}
          />
          <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center' }}>
            <button onClick={search} disabled={searchDisabled} style={{ ...bt(searchDisabled), padding: '10px 28px' }}>
              {searching ? '🔍 AI 分析中…' : !apiKey.trim() ? '请先设置 API Key' : '🔍 搜索匹配项目'}
            </button>
            <span style={{ fontSize: 11, color: '#3a5a45' }}>⌘ + Enter 快捷提交</span>
          </div>
          {searchError && <div style={er}>{searchError}</div>}
        </section>

        {searching && (
          <div style={{ textAlign: 'center', padding: '36px 0', color: '#4a7a55' }}>
            <div style={{ fontSize: 30, marginBottom: 10, display: 'inline-block', animation: 'spin 1.4s linear infinite' }}>◌</div>
            <div style={{ fontSize: 12, letterSpacing: 2 }}>
              {searchMode === 'stars'
                ? ('AI 正在从 ' + stars.length + ' 个 Stars 中匹配，并搜索新项目…')
                : 'AI 正在语义检索相关项目并按星标排序…'}
            </div>
            <style>{`@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}`}</style>
          </div>
        )}
        {hasResults && summary && (
          <div style={{ marginBottom: 18, fontSize: 13, color: '#7ecf90' }}>📋 {summary}</div>
        )}
        {hasResults && (
          <div>
            {searchMode === 'semantic' ? (
              <section>
                <div style={lbl}>{'🌐 语义检索结果 — ' + semanticResults.length + ' 个（按星标排序）'}</div>
                {semanticResults.map((r, i) => <RepoCard key={r.full_name || i} repo={r} rank={i + 1} source="semantic" />)}
              </section>
            ) : (
              <>
                {starResults.length > 0 ? (
                  <section style={{ marginBottom: 30 }}>
                    <div style={lbl}>{'⭐ 来自你的 STARS — ' + starResults.length + ' 个匹配'}</div>
                    {starResults.map((r, i) => <RepoCard key={r.full_name || i} repo={r} rank={i + 1} source="stars" />)}
                  </section>
                ) : (
                  <div style={{ marginBottom: 20, fontSize: 12, color: '#4a7a55' }}>⚠ 你的 Stars 中未找到强相关项目</div>
                )}
                {externalResults.length > 0 && (
                  <section>
                    <div style={lbl}>{'🌐 AI 新发现 — ' + externalResults.length + ' 个推荐（未收藏）'}</div>
                    {externalResults.map((r, i) => <RepoCard key={r.full_name || i} repo={r} rank={i + 1} source="external" />)}
                  </section>
                )}
              </>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
