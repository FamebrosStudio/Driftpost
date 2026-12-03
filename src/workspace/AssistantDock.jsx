import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, CircleAlert, ExternalLink, Globe2, LoaderCircle, ShieldCheck, Sparkles, X } from 'lucide-react';
import { api, apiRequestUrl } from '../lib.js';
import { AI_ACCESS_HEADER, readAiGrantForAccessToken } from '../ai-access.js';
import './assistant-dock.css';

const TOOL_LABELS = {
  driftpost_get_workspace_brief: 'Loading workspace context',
  driftpost_list_accounts: 'Checking connected accounts',
  driftpost_search_accounts: 'Finding the requested account',
  driftpost_get_brand_profile: 'Loading the brand profile',
  driftpost_list_scheduled_posts: 'Checking the schedule',
  driftpost_get_post_history: 'Reviewing post history',
  driftpost_get_failed_posts: 'Checking failed posts',
  driftpost_list_automations: 'Checking automations',
  driftpost_get_publish_status: 'Checking publish status',
  driftpost_list_meta_ads: 'Checking Meta Ads',
  driftpost_get_meta_ad_assets: 'Loading Meta Ad accounts and Pages',
  driftpost_prepare_meta_ad: 'Preparing an ad draft for review',
  driftpost_approve_meta_ad: 'Preparing a paid campaign launch',
  driftpost_edit_published_ad: 'Preparing a live Meta Ads change',
  driftpost_search_web: 'Researching the web',
  driftpost_open_workspace_page: 'Opening the workspace',
  driftpost_generate_caption: 'Writing caption options',
  driftpost_get_analytics: 'Loading account analytics',
  driftpost_list_account_groups: 'Loading account groups',
  driftpost_save_account_groups: 'Saving account groups',
  driftpost_configure_automation: 'Preparing automation changes',
  driftpost_list_business_reviews: 'Reading business reviews',
  driftpost_reply_business_review: 'Preparing public review reply',
  driftpost_move_scheduled_post: 'Moving the scheduled post',
  driftpost_disconnect_account: 'Preparing account disconnection',
  driftpost_delete_published_post: 'Preparing to delete a published post',
};

const makeId = () => globalThis.crypto?.randomUUID?.() || `assistant-${Date.now()}-${Math.random()}`;

function describeConfirmedAction(response) {
  const action = response?.tool || '';
  const result = response?.result || {};
  if (Array.isArray(result.results)) {
    const successes = result.results.filter((item) => item.ok === true);
    const failures = result.results.filter((item) => item.ok === false);
    const summary = `${successes.length} destination${successes.length === 1 ? '' : 's'} succeeded`;
    const failureDetails = failures
      .slice(0, 3)
      .map((item) => `${item.account_name || item.platform || 'Destination'}: ${item.error || 'failed'}`)
      .join('; ');
    return failures.length ? `${summary}; ${failures.length} failed${failureDetails ? ` (${failureDetails})` : ''}.` : `${summary}.`;
  }
  if (action === 'driftpost_publish_post') {
    return result.job_id ? `Publishing started. Job ID: ${result.job_id}` : 'The publish request was accepted.';
  }
  if (action === 'driftpost_schedule_post') return 'The post was scheduled.';
  if (action === 'driftpost_cancel_scheduled_post') return 'The scheduled post was canceled.';
  if (action === 'driftpost_approve_meta_ad') return 'The Meta ad launch was submitted to Meta.';
  if (action === 'driftpost_edit_published_ad') return 'The published Meta ad was updated.';
  if (action === 'driftpost_reply_business_review') return 'The review reply was posted.';
  if (action === 'driftpost_disconnect_account') return 'The account was disconnected.';
  if (action === 'driftpost_configure_automation') return 'The automation settings were saved.';
  if (result.ok === false) return result.error || 'The action did not succeed.';
  return 'The action completed.';
}

export default function AssistantDock({ session, currentView = 'workspace', onNavigate = () => {} }) {
  const token = session?.access_token || '';
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, open]);

  const updateMessage = (id, updater) => {
    setMessages((current) => current.map((item) => item.id === id ? updater(item) : item));
  };

  const submit = async (event) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || busy || !token) return;
    const userMessage = { id: makeId(), role: 'user', content: text };
    const assistantMessage = {
      id: makeId(),
      role: 'assistant',
      content: '',
      activities: [],
      sources: [],
      busy: true,
    };
    const history = messages
      .filter((item) => ['user', 'assistant'].includes(item.role) && item.content)
      .slice(-8)
      .map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setDraft('');
    setBusy(true);
    setError('');
    try {
      const grant = readAiGrantForAccessToken(token);
      const response = await fetch(apiRequestUrl('/api/assistant/turn', 'POST'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(grant ? { [AI_ACCESS_HEADER]: grant } : {}),
        },
        body: JSON.stringify({ message: text, history, current_view: currentView }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'The assistant could not start this task.');
      }
      if (!response.body) throw new Error('Live assistant response is not supported by this browser.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handleLine = (line) => {
        if (!line.trim()) return;
        let eventData;
        try { eventData = JSON.parse(line); } catch { return; }
        if (eventData.type === 'tool_start') {
          updateMessage(assistantMessage.id, (item) => ({
            ...item,
            activities: [...item.activities, {
              tool: eventData.tool,
              label: TOOL_LABELS[eventData.tool] || `Using ${String(eventData.tool || 'tool').replace(/^driftpost_/, '').replaceAll('_', ' ')}`,
              state: 'working',
            }],
          }));
        } else if (eventData.type === 'navigate') {
          onNavigate(eventData.page);
        } else if (eventData.type === 'tool_result' || eventData.type === 'tool_error') {
          updateMessage(assistantMessage.id, (item) => {
            const activities = [...item.activities];
            let index = -1;
            for (let cursor = activities.length - 1; cursor >= 0; cursor -= 1) {
              if (activities[cursor].tool === eventData.tool && activities[cursor].state === 'working') {
                index = cursor;
                break;
              }
            }
            if (index >= 0) activities[index] = {
              ...activities[index],
              state: eventData.type === 'tool_result' ? 'done' : 'error',
              label: eventData.summary || activities[index].label,
            };
            return {
              ...item,
              activities,
              sources: eventData.sources?.length ? eventData.sources : item.sources,
            };
          });
        } else if (eventData.type === 'approval_required' || eventData.type === 'final') {
          updateMessage(assistantMessage.id, (item) => ({
            ...item,
            content: eventData.message || '',
            pendingAction: eventData.pending_action || null,
            busy: false,
          }));
        } else if (eventData.type === 'error') {
          updateMessage(assistantMessage.id, (item) => ({ ...item, content: eventData.message || '', busy: false, failed: true }));
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        lines.forEach(handleLine);
        if (done) break;
      }
      if (buffer.trim()) handleLine(buffer);
    } catch (requestError) {
      updateMessage(assistantMessage.id, (item) => ({
        ...item,
        content: requestError.message || 'The assistant could not complete this task.',
        busy: false,
        failed: true,
      }));
    } finally {
      setBusy(false);
    }
  };

  const confirmAction = async (message) => {
    if (!message.pendingAction || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/assistant/confirm', token, {
        method: 'POST',
        body: { action_id: message.pendingAction.id },
      });
      updateMessage(message.id, (item) => ({
        ...item,
        pendingAction: null,
        content: `${item.content}\n\n${describeConfirmedAction(result)}`,
      }));
    } catch (requestError) {
      setError(requestError.message || 'That action could not be confirmed.');
    } finally {
      setBusy(false);
    }
  };

  const dismissAction = (id) => updateMessage(id, (item) => ({ ...item, pendingAction: null }));

  const quickPrompt = (text) => {
    setDraft(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <>
      <button
        type="button"
        className={`assistant-launcher${open ? ' is-open' : ''}`}
        aria-label={open ? 'Close Driftpost assistant' : 'Open Driftpost assistant'}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X size={21} /> : <Sparkles size={22} />}
        {!open && <span className="assistant-launcher-pulse" aria-hidden="true" />}
      </button>

      <aside className={`assistant-panel${open ? ' is-open' : ''}`} aria-hidden={!open} aria-label="Driftpost AI assistant">
        <header className="assistant-header">
          <div className="assistant-header-brand">
            <span className="assistant-brand-icon"><Sparkles size={17} /></span>
            <div><strong>Driftpost assistant</strong><small>Workspace operator · live tools</small></div>
          </div>
          <button type="button" className="assistant-close" onClick={() => setOpen(false)} aria-label="Close assistant"><X size={19} /></button>
        </header>

        <div className="assistant-trust-note">
          <ShieldCheck size={14} />
          <span>Private to your workspace. Publishing and other high-impact actions ask first.</span>
        </div>

        <div className="assistant-messages" ref={listRef} aria-live="polite">
          {!messages.length ? (
            <div className="assistant-welcome">
              <span className="assistant-welcome-mark"><Sparkles size={24} /></span>
              <h2>What can I take off your plate?</h2>
              <p>I can work with your connected accounts, brand profiles, schedule, post history, and automations. Ask for current research and I’ll browse the web too.</p>
              <div className="assistant-suggestions">
                <button type="button" onClick={() => quickPrompt('Write a caption for this post: ')}>Draft a caption <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('What posts are scheduled next?')}>Check my schedule <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('Find recent research and references for a social campaign about…')}>Research an idea <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('Show me any failed posts and what needs attention.')}>Review failed posts <span>↗</span></button>
              </div>
            </div>
          ) : messages.map((message) => (
            <article className={`assistant-message assistant-message--${message.role}`} key={message.id}>
              {message.role === 'assistant' && <span className="assistant-message-avatar"><Sparkles size={13} /></span>}
              <div className="assistant-message-body">
                {message.content && <p>{message.content}</p>}
                {message.activities?.length > 0 && (
                  <div className="assistant-activity-list">
                    {message.activities.map((activity, index) => (
                      <div className={`assistant-activity is-${activity.state}`} key={`${activity.tool}-${index}`}>
                        {activity.state === 'working' ? <LoaderCircle size={13} className="assistant-spin" /> : activity.state === 'error' ? <CircleAlert size={13} /> : <Check size={13} />}
                        <span>{activity.label}</span>
                      </div>
                    ))}
                  </div>
                )}
                {message.busy && !message.activities?.length && (
                  <div className="assistant-thinking"><span /><span /><span /> <small>Thinking</small></div>
                )}
                {message.sources?.length > 0 && (
                  <div className="assistant-sources">
                    {message.sources.map((source) => (
                      <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
                        <Globe2 size={12} />{source.title || source.url}<ExternalLink size={11} />
                      </a>
                    ))}
                  </div>
                )}
                {message.pendingAction && (
                  <div className="assistant-approval-card">
                    <div><ShieldCheck size={15} /><strong>Confirmation required</strong></div>
                    <p>{message.pendingAction.summary}</p>
                    <div className="assistant-approval-actions">
                      <button type="button" className="assistant-approve" disabled={busy} onClick={() => confirmAction(message)}>Confirm action</button>
                      <button type="button" className="assistant-decline" disabled={busy} onClick={() => dismissAction(message.id)}>Not now</button>
                    </div>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>

        {error && <div className="assistant-error" role="alert">{error}</div>}

        <form className="assistant-composer" onSubmit={submit}>
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                submit(event);
              }
            }}
            placeholder="Ask Driftpost to do something…"
            aria-label="Message Driftpost assistant"
            maxLength={3000}
            rows={2}
            disabled={busy}
          />
          <div className="assistant-composer-foot">
            <span><Globe2 size={12} /> Web research available</span>
            <button type="submit" aria-label="Send message" disabled={busy || !draft.trim()}>
              {busy ? <LoaderCircle size={16} className="assistant-spin" /> : <ArrowUp size={17} />}
            </button>
          </div>
        </form>
      </aside>
      {open && <button className="assistant-scrim" type="button" aria-label="Close assistant panel" onClick={() => setOpen(false)} />}
    </>
  );
}
