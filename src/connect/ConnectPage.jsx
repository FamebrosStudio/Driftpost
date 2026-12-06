import React, { useEffect, useMemo, useState } from 'react';
import { api, groupBrands, matchesSearchText, PLATFORMS } from '../lib.js';
import BrandIcon from '../brand.jsx';
import MineralSurface from '../components/ui/MineralSurface.jsx';
import './connect.css';

const HINTS = {
  youtube: 'Google OAuth · one channel per login',
  instagram: 'Meta · needs a Business/Creator account linked to a Page',
  facebook: 'Meta · Facebook Login with your Page',
  x: 'x.com OAuth2 · post and reply permissions',
};

const BrandDot = ({ pid }) => <BrandIcon id={pid} size={14} />;

export default function ConnectPage({ session, onContinue, onHistory, onSignOut, embedded = false }) {
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [msgKind, setMsgKind] = useState('ok');
  const [accountSearch, setAccountSearch] = useState({});
  const [openPlatforms, setOpenPlatforms] = useState({});
  const [brandsOpen, setBrandsOpen] = useState(false);
  const [confirmDropId, setConfirmDropId] = useState('');
  const [config, setConfig] = useState(null);
  const say = (m, k = 'ok') => { setMsg(m); setMsgKind(k); };

  useEffect(() => {
    api('/api/config', session.access_token)
      .then((d) => setConfig(d))
      .catch(() => setConfig(null));
  }, [session.access_token]);

  useEffect(() => { document.title = 'Connect accounts · Driftpost'; }, []);

  const load = () => {
    setLoading(true);
    api('/api/connections', session.access_token)
      .then((d) => setConnections(d.connections || []))
      .catch(() => say('Could not load your accounts. Check the API and try again.', 'err'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [session.access_token]);

  // OAuth returns here with ?connected=platform or ?oauth_error=msg.
  // Only known platform results earn a success message — anything else is
  // noise (the server appends details like "youtube (Name)" after the id).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const ok = p.get('connected');
    const bad = p.get('oauth_error');
    const known = ['youtube', 'facebook', 'instagram', 'x'];
    if (ok === 'meta') {
      say(`Meta connected. ${p.get('connected_details') || 'Refreshing your account list.'}`);
    } else if (ok && known.some((id) => ok === id || ok.startsWith(`${id} `) || ok.startsWith(`${id}(`))) {
      const label = ok[0].toUpperCase() + ok.slice(1);
      say(`${label} connected.`);
    }
    if (bad) say(`Connection failed: ${bad}`, 'err');
    if (ok || bad) {
      window.history.replaceState({}, '', window.location.pathname);
      load();
    }
  }, []);

  const connect = async (platform) => {
    setBusy(platform);
    say('');
    try {
      const data = await api(`/api/oauth/${platform}/start`, session.access_token, { method: 'POST' });
      window.location.assign(data.url);
    } catch (e) {
      say(e.message || 'Could not start the connection.', 'err');
      setBusy('');
    }
  };

  const disconnect = async (c) => {
    setBusy(c.id);
    try {
      await api(`/api/connections/${c.id}`, session.access_token, { method: 'DELETE' });
      setConnections((cs) => cs.filter((x) => x.id !== c.id));
      setConfirmDropId('');
      say(`${c.account_name} disconnected.`);
    } catch (e) {
      say(e.message || 'Disconnect failed.', 'err');
    } finally {
      setBusy('');
    }
  };

  const listFor = (pid) => {
    const query = accountSearch[pid] || '';
    return connections.filter((c) => c.platform === pid && matchesSearchText(query, c.account_name, c.username, c.handle, c.platform_account_id, pLabel(pid)));
  };
  const pLabel = (pid) => PLATFORMS.find((platform) => platform.id === pid)?.name || pid;
  const brands = useMemo(() => groupBrands(connections), [connections]);
  const total = connections.length;

  return (
    <div className="connect">
      <div className="connect-in">
        {!embedded && <div className="cn-top">
          <span />
          <span className="cn-top-right">
            <button type="button" className="cn-link" onClick={onHistory}>History</button>
            <button type="button" className="cn-link" onClick={onSignOut}>Sign out</button>
          </span>
        </div>}

        <header className="cn-head">
          <span className="cn-badge">01 / Connect channels</span>
          <h1>Connect your accounts</h1>
          <p>Bring your publishing accounts into one secure workspace. Pick exactly which destinations receive each post.</p>
        </header>

        <section className="cn-connect-overview" aria-live="polite">
          <span className="cn-connect-count">{total.toString().padStart(2, '0')}</span>
          <div><b>{total ? `${total} connected account${total === 1 ? '' : 's'}` : 'Your workspace starts here'}</b>
            <small>{total ? 'You can add or remove accounts any time.' : 'Connect at least one channel to continue to account setup.'}</small></div>
          <span className="cn-connect-next">Next · Organize <span aria-hidden="true">→</span></span>
        </section>

        <div className="cn-strip" aria-label="Your journey">
          <span className="cn-step now"><b>1</b> Accounts</span>
          <span className="cn-step"><b>2</b> Account Setup</span>
          <span className="cn-step"><b>3</b> Content</span>
          <span className="cn-step"><b>4</b> Publishing</span>
        </div>

        {msg && <div className={msgKind === 'err' ? 'cn-msg err' : 'cn-msg ok'}>{msg}{msgKind === 'err' && <div style={{ marginTop: 8 }}><button type="button" className="cn-connect ghost" style={{ width: 'auto', marginTop: 0, padding: '9px 18px' }} onClick={load}>Retry</button></div>}</div>}

        {config && !config.meta && (
          <div className="cn-msg err" style={{ marginTop: 12 }}>
            Meta (Facebook/Instagram) is not configured on the API yet. The administrator must set META_APP_ID, META_APP_SECRET and META_REDIRECT_URI (and META_CONFIG_ID for Instagram) in the API environment, then redeploy. YouTube and X still work.
          </div>
        )}
        {loading ? (
          <div className="cn-loading-grid" role="status" aria-label="Loading connected accounts">
            {PLATFORMS.map((platform) => <div className="cn-loading-card" key={platform.id}><i /><b /><span /><span /></div>)}
          </div>
        ) : (
          <>
            <div className="cn-summary">
              {PLATFORMS.map((p) => {
                const n = connections.filter((c) => c.platform === p.id).length;
                return (
                  <span key={p.id} className={n ? 'cn-pill has' : 'cn-pill'}>
                    <BrandDot pid={p.id} /> {p.name} {n}
                  </span>
                );
              })}
            </div>

            <div className="cn-grid">
              {PLATFORMS.map((p) => {
                const list = listFor(p.id);
                const accountCount = connections.filter((c) => c.platform === p.id).length;
                const searchingAccounts = !!String(accountSearch[p.id] || '').trim();
                const isOpen = Boolean(openPlatforms[p.id] || searchingAccounts);
                return (
                  <MineralSurface key={p.id} className="bg-glow" backgroundColor="#09090b" borderRadius={0} glowColor="199 95 74" colors={['#fafafa', '#d4d4d8', '#fafafa']} fillOpacity={0.12} glowRadius={22}><div className={list.length ? 'cn-card linked' : 'cn-card'}>
                    <div className="cn-card-head">
                      <span className="cn-ic"><BrandIcon id={p.id} size={18} /></span>
                      <span>
                        <b>{p.name}</b>
                          <small>{searchingAccounts ? `${list.length} match${list.length === 1 ? '' : 'es'} of ${accountCount}` : accountCount ? `${accountCount} connected` : 'Not connected'}</small>
                      </span>
                    </div>
                    <p className="cn-hint">{HINTS[p.id]}</p>
                    {accountCount > 0 && <input className="cn-search" type="search" value={accountSearch[p.id] || ''} onChange={(e) => setAccountSearch((s) => ({ ...s, [p.id]: e.target.value }))} placeholder={`Search ${p.name} accounts`} aria-label={`Search ${p.name} accounts`} />}
                    <div className={`dp-collapse ${isOpen ? 'is-open' : ''}`}>
                      <div
                        role="button"
                        tabIndex={0}
                        className="dp-collapse-trigger"
                        aria-expanded={isOpen}
                        onClick={() => {
                          if (searchingAccounts && isOpen) {
                            setAccountSearch((s) => ({ ...s, [p.id]: '' }));
                          }
                          setOpenPlatforms((prev) => ({ ...prev, [p.id]: !isOpen }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (searchingAccounts && isOpen) {
                              setAccountSearch((s) => ({ ...s, [p.id]: '' }));
                            }
                            setOpenPlatforms((prev) => ({ ...prev, [p.id]: !isOpen }));
                          }
                        }}
                      >
                        <span>{list.length ? `${list.length} ${p.name} account${list.length === 1 ? '' : 's'}` : `No ${p.name} accounts`}</span>
                      </div>
                      {isOpen && (
                        <div className="dp-collapse-body">
                          <div className="cn-list">
                            {list.length ? list.map((c) => (
                              <div key={c.id} className="cn-acct">
                                <span className="cn-av">{(c.account_name || '?')[0].toUpperCase()}</span>
                                <span style={{ minWidth: 0, flex: 1 }}>
                                  <b title={c.account_name}>{c.account_name}</b>
                                  <small>{p.name}</small>
                                </span>
                                <button
                                  type="button"
                                  className="cn-drop"
                                  disabled={!!busy}
                                  onClick={(e) => { e.stopPropagation(); void disconnect(c); }}
                                >
                                  {busy === c.id ? 'Disconnecting…' : 'Disconnect'}
                                </button>
                              </div>
                            )) : (
                              <div className="cn-empty">{connections.some((c) => c.platform === p.id) ? 'No accounts match that search.' : `No ${p.name} account yet.`}</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className={list.length ? 'cn-connect ghost' : 'cn-connect'}
                      disabled={!!busy}
                      onClick={() => connect(p.id)}
                    >
                      {busy === p.id ? 'Opening…' : list.length ? `Connect another ${p.name} account` : `Connect ${p.name}`}
                    </button>
                  </div></MineralSurface>
                );
              })}
            </div>

            {brands.length > 0 && (
              <div className={`dp-collapse cn-brands-collapse ${brandsOpen ? 'is-open' : ''}`}>
                <div
                  role="button"
                  tabIndex={0}
                  className="dp-collapse-trigger"
                  aria-expanded={brandsOpen}
                  onClick={() => setBrandsOpen((v) => !v)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setBrandsOpen((v) => !v);
                    }
                  }}
                >
                  <span>Brands we found ({brands.length})</span>
                </div>
                {brandsOpen && (
                  <div className="dp-collapse-body">
                    <div className="cn-brands">
                      <p className="sub">We matched your connected accounts into {brands.length} brand{brands.length === 1 ? '' : 's'} — you can change this next.</p>
                      {brands.slice(0, 12).map((b) => (
                        <div key={b.key} className="cn-brand-row">
                          <b title={b.label}>{b.label}</b>
                          <span className="cn-dots">
                            {Object.keys(b.map).map((pid) => <BrandDot key={pid} pid={pid} />)}
                          </span>
                          <small style={{ color: 'var(--faint)' }}>{Object.keys(b.map).length} acct</small>
                        </div>
                      ))}
                      {brands.length > 12 && <p className="cn-hint" style={{ marginTop: 10 }}>+ {brands.length - 12} more brands</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="cn-bar">
        <button type="button" className="cn-next" disabled={!total || loading} onClick={onContinue}>
          Continue to Account Setup →
        </button>
        {!total && <p className="cn-hintline">Connect at least one account to continue</p>}
      </div>
    </div>
  );
}
