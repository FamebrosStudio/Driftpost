import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, CircleAlert, ExternalLink, Globe2, LoaderCircle, MessageSquarePlus, Paperclip, ShieldCheck, Sparkles, X } from 'lucide-react';
import { api, apiRequestUrl } from '../lib.js';
import { AI_ACCESS_HEADER, readAiGrantForAccessToken } from '../ai-access.js';
import './assistant-dock.css';
import { metaAdsStorageKey } from './metaAdsAssistantContext.js';
import CallChip from './CallChip.jsx';
import ThoughtLine from './ThoughtLine.jsx';
import { buildAssistantHistory, MAX_ASSISTANT_CHATS, normalizeAssistantChats } from './assistantChatHistory.js';

const TOOL_LABELS = {
  driftpost_resolve_meta_ad_setup: 'Verifying ad account, Page, campaign and creative',
  driftpost_list_meta_campaigns: 'Loading Meta campaigns',
  driftpost_list_meta_adsets: 'Loading Meta AdSets',
  driftpost_search_meta_locations: 'Finding audience locations',
  driftpost_search_meta_interests: 'Finding Meta interests',
  driftpost_list_meta_page_posts: 'Finding Page creative',
  driftpost_get_meta_ad_details: 'Reading ad details',
  driftpost_update_meta_ad_draft: 'Updating the review draft',
  driftpost_reject_meta_ad: 'Discarding the ad draft',
  driftpost_prepare_meta_ad_in_adset: 'Preparing an ad in the selected AdSet',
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
const iconForTool = (tool = '') => {
  if (tool.includes('search_web')) return 'globe';
  if (tool.includes('meta')) return 'image';
  if (tool.includes('brand')) return 'database';
  if (tool.includes('account')) return 'settings';
  if (tool.includes('prepare') || tool.includes('approve') || tool.includes('publish')) return 'send';
  return 'terminal';
};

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

export default function AssistantDock({ session, currentView = 'workspace', onNavigate = () => {}, presentation = 'dock', pageContext, onMetaAdsDraft, onMediaAttach, onActionComplete, hidden = false }) {
  const token = session?.access_token || '';
  const inline = presentation === 'inline';
  const Panel = inline ? 'section' : 'aside';
  const busyRef = useRef(false);
  const requestRef = useRef(null);
  const generationRef = useRef(0);
  const userId = session?.user?.id || '';
  const storageKey = inline ? metaAdsStorageKey(userId, 'prompt') : null;
  const chatsStorageKey = userId ? metaAdsStorageKey(userId, `assistant-chats-${inline ? 'meta-ads' : 'workspace'}`) : null;
  const restoredKeyRef = useRef(null);
  const skipSaveRef = useRef(false);
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState('');
  const [hydratedChatKey, setHydratedChatKey] = useState('');
  const callbacksRef = useRef({ onMetaAdsDraft, onMediaAttach, onActionComplete, onNavigate, pageContext });
  callbacksRef.current = { onMetaAdsDraft, onMediaAttach, onActionComplete, onNavigate, pageContext };
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const mediaInputRef = useRef(null);
  const [attachedMedia, setAttachedMedia] = useState(null);

  useEffect(() => {
    generationRef.current += 1;
    requestRef.current?.abort();
    busyRef.current = false;
    setBusy(false);
    setMessages([]);
    setError('');
    let saved = '';
    try { saved = storageKey ? JSON.parse(localStorage.getItem(storageKey) || '""') : ''; } catch {}
    setDraft(typeof saved === 'string' ? saved : '');
    restoredKeyRef.current = storageKey;
    skipSaveRef.current = true;
    return () => { generationRef.current += 1; requestRef.current?.abort(); };
  }, [userId, storageKey]);

  useEffect(() => {
    setMessages([]);
    setChats([]);
    setActiveChatId('');
    setHydratedChatKey('');
    let savedChats = [];
    try {
      savedChats = normalizeAssistantChats(JSON.parse(chatsStorageKey ? localStorage.getItem(chatsStorageKey) || '[]' : '[]'));
    } catch {}
    const active = savedChats[0] || {
      id: makeId(), title: 'New chat',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [],
    };
    if (!savedChats.length && chatsStorageKey) savedChats = [active];
    setChats(savedChats);
    setActiveChatId(active?.id || '');
    setMessages(active?.messages || []);
    setHydratedChatKey(chatsStorageKey || '');
  }, [userId, chatsStorageKey]);

  useEffect(() => {
    if (!chatsStorageKey || hydratedChatKey !== chatsStorageKey) return;
    const stamp = new Date().toISOString();
    setChats((current) => {
      const index = current.findIndex((chat) => chat.id === activeChatId);
      if (index < 0) return current;
      const messagesForChat = messages.length > 60 ? [messages[0], ...messages.slice(-59)] : messages;
      const firstPrompt = messagesForChat.find((item) => item.role === 'user')?.content?.trim() || '';
      const updated = {
        ...current[index],
        title: current[index].title === 'New chat' && firstPrompt ? firstPrompt.slice(0, 56) : current[index].title,
        updatedAt: stamp,
        messages: messagesForChat,
      };
      if (current[index].messages === messagesForChat && current[index].title === updated.title) return current;
      return current.map((chat, chatIndex) => chatIndex === index ? updated : chat);
    });
  }, [messages, activeChatId, chatsStorageKey, hydratedChatKey]);

  useEffect(() => {
    if (!chatsStorageKey || hydratedChatKey !== chatsStorageKey) return;
    try {
      const serializable = normalizeAssistantChats(chats).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      localStorage.setItem(chatsStorageKey, JSON.stringify(serializable.slice(0, MAX_ASSISTANT_CHATS)));
    } catch {
      setError('Chat history could not be saved in this browser. Your current conversation is still available until this page closes.');
    }
  }, [chats, chatsStorageKey, hydratedChatKey]);

  useEffect(() => {
    if (!storageKey || restoredKeyRef.current !== storageKey) return;
    if (skipSaveRef.current) { skipSaveRef.current = false; return; }
    try { localStorage.setItem(storageKey, JSON.stringify(draft)); } catch {}
  }, [draft, storageKey]);

  useEffect(() => {
    if (hidden || (!open && !inline)) return undefined;
    // Only steal focus on initial open or first message, not every stream event
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [messages.length > 0, open, inline, hidden]);

  const updateMessage = (id, updater) => {
    setMessages((current) => current.map((item) => item.id === id ? updater(item) : item));
  };

  const pickAttachedMedia = (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) return setError('Attach an image or video file.');
    if (file.size > 400 * 1024 * 1024) return setError('That media file is larger than the 400 MB upload limit.');
    setError('');
    setAttachedMedia(file);
  };

  const submit = async (event) => {
    event?.preventDefault();
    const mediaFile = attachedMedia;
    const text = draft.trim() || (mediaFile ? `Use this attached ${mediaFile.type.startsWith('video/') ? 'video' : 'image'} as the creative for my ad.` : '');
    if (!text || busyRef.current || !token) return;
    busyRef.current = true;
    const generation = generationRef.current;
    const controller = new AbortController();
    requestRef.current = controller;
    if (mediaFile) callbacksRef.current.onMediaAttach?.(mediaFile);
    const userMessage = { id: makeId(), role: 'user', at: Date.now(), content: mediaFile ? `${text}\n[Attached media: ${mediaFile.name}]` : text };
    const assistantMessage = {
      id: makeId(),
      at: Date.now(),
      role: 'assistant',
      content: '',
      activities: [],
      sources: [],
      busy: true,
    };
    const history = buildAssistantHistory(messages);
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setDraft('');
    setAttachedMedia(null);
    setBusy(true);
    setError('');
    try {
      const grant = readAiGrantForAccessToken(token);
      const response = await fetch(apiRequestUrl('/api/assistant/turn', 'POST'), {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(grant ? { [AI_ACCESS_HEADER]: grant } : {}),
        },
        body: JSON.stringify({ message: text, history, current_view: currentView, ...((pageContext || mediaFile) ? { page_context: mediaFile ? { ...(pageContext || {}), meta_ads: { ...(pageContext?.meta_ads || {}), uploaded_media: { name: mediaFile.name, type: mediaFile.type, size: mediaFile.size } } } : pageContext } : {}) }),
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
        if (generation !== generationRef.current) return;
        if (!line.trim()) return;
        let eventData;
        try { eventData = JSON.parse(line); } catch { return; }
        if (eventData.type === 'meta_ads_form') {
          callbacksRef.current.onMetaAdsDraft?.(eventData.fields, eventData.summary);
          updateMessage(assistantMessage.id, (item) => ({ ...item, content: eventData.summary || 'Setup updated. Review the fields before preparing your ad.' }));
        } else if (eventData.type === 'meta_ads_result') {
          callbacksRef.current.onActionComplete?.(eventData);
        } else if (eventData.type === 'tool_start') {
          updateMessage(assistantMessage.id, (item) => ({
            ...item,
            activities: [...item.activities, {
              tool: eventData.tool,
              label: TOOL_LABELS[eventData.tool] || `Using ${String(eventData.tool || 'tool').replace(/^driftpost_/, '').replaceAll('_', ' ')}`,
              state: 'working',
              startedAt: Date.now(),
            }],
          }));
        } else if (eventData.type === 'navigate') {
          callbacksRef.current.onNavigate?.(eventData.page);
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
              endedAt: Date.now(),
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
            pendingAction: eventData.pending_action ? { ...eventData.pending_action, request_key: eventData.pending_action.request_key || eventData.request_key } : null,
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
      if (generation !== generationRef.current || controller.signal.aborted) return;
      updateMessage(assistantMessage.id, (item) => ({
        ...item,
        content: requestError.message || 'The assistant could not complete this task.',
        busy: false,
        failed: true,
      }));
    } finally {
      if (generation === generationRef.current) {
        busyRef.current = false;
        setBusy(false);
        updateMessage(assistantMessage.id, (item) => ({ ...item, busy: false }));
      }
    }
  };

  const confirmAction = async (message) => {
    if (!message.pendingAction || busyRef.current || !token) return;
    busyRef.current = true;
    const generation = generationRef.current;
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/assistant/confirm', token, {
        method: 'POST',
        body: { action_id: message.pendingAction.id, ...(message.pendingAction.request_key ? { request_key: message.pendingAction.request_key } : {}), ...(message.pendingAction._edits || {}) },
      });
      if (generation !== generationRef.current) return;
      onActionComplete?.(result);
      updateMessage(message.id, (item) => ({
        ...item,
        pendingAction: null,
        content: `${item.content}\n\n${describeConfirmedAction(result)}`,
      }));
    } catch (requestError) {
      if (generation !== generationRef.current) return;
      updateMessage(message.id, (item) => ({ ...item, pendingAction: null }));
      const expired = requestError.status === 410 || /expired|not found|no longer available/i.test(requestError.message || '');
      setError(expired
        ? 'This confirmation is no longer available. Ask for a fresh review before approving again.'
        : `${requestError.message || 'The action outcome could not be verified.'} This confirmation will not be retried. Check the current campaign state and request a fresh review before approving again.`);
    } finally {
      if (generation === generationRef.current) { busyRef.current = false; setBusy(false); }
    }
  };

  const dismissAction = async (message) => {
    if (!message.pendingAction || busyRef.current || !token) return;
    busyRef.current = true;
    const generation = generationRef.current;
    setBusy(true);
    setError('');
    try {
      await api('/api/assistant/cancel', token, {
        method: 'POST',
        body: { action_id: message.pendingAction.id },
      });
      if (generation !== generationRef.current) return;
      updateMessage(message.id, (item) => ({ ...item, pendingAction: null, content: `${item.content}\n\nConfirmation dismissed.` }));
    } catch (requestError) {
      if (generation !== generationRef.current) return;
      setError(requestError.message || 'Could not dismiss this confirmation. It is still pending.');
    } finally {
      if (generation === generationRef.current) { busyRef.current = false; setBusy(false); }
    }
  };

  const quickPrompt = (text) => {
    setDraft(text);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const startNewChat = () => {
    if (busyRef.current) return;
    const now = new Date().toISOString();
    const chat = { id: makeId(), title: 'New chat', createdAt: now, updatedAt: now, messages: [] };
    setChats((current) => [chat, ...current].slice(0, MAX_ASSISTANT_CHATS));
    setActiveChatId(chat.id);
    setMessages([]);
    setDraft('');
    setError('');
  };

  const openChat = (id) => {
    if (busyRef.current || id === activeChatId) return;
    const chat = chats.find((item) => item.id === id);
    if (!chat) return;
    setActiveChatId(chat.id);
    setMessages(chat.messages || []);
    setError('');
  };

  if (hidden) return null;
  return (
    <>
      {!inline && <button
        type="button"
        className={`assistant-launcher${open ? ' is-open' : ''}`}
        aria-label={open ? 'Close Driftpost assistant' : 'Open Driftpost assistant'}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X size={21} /> : <Sparkles size={22} />}
        {!open && <span className="assistant-launcher-pulse" aria-hidden="true" />}
      </button>}

      <Panel className={`assistant-panel${inline ? ' assistant-inline' : ''}${open || inline ? ' is-open' : ''}`} aria-hidden={!open && !inline} aria-label={inline ? 'Meta Ads assistant' : 'Driftpost AI assistant'}>
        <header className="assistant-header">
          <div className="assistant-header-brand">
            <span className="assistant-brand-icon"><Sparkles size={17} /></span>
            <div><strong>{inline ? 'Build your Meta ad with a prompt' : 'Driftpost assistant'}</strong><small>{inline ? 'Research · audience · creative · review · campaign management' : 'Workspace operator · live tools'}</small></div>
          </div>
          <div className="assistant-header-actions">
            <button type="button" className="assistant-chat-new" onClick={startNewChat} disabled={busy} aria-label="Start a new chat">
              <MessageSquarePlus size={14} /><span>New chat</span>
            </button>
            <select className="assistant-chat-history" aria-label="Chat history" value={activeChatId} onChange={(event) => openChat(event.target.value)} disabled={busy || !chats.length}>
              {!chats.length ? <option value="">Chat history</option> : null}
              {chats.map((chat) => <option key={chat.id} value={chat.id}>{chat.title || 'New chat'}</option>)}
            </select>
            {!inline && <button type="button" className="assistant-close" onClick={() => setOpen(false)} aria-label="Close assistant"><X size={19} /></button>}
          </div>
        </header>

        <div className="assistant-trust-note">
          <ShieldCheck size={14} />
          <span>Private to your workspace. Publishing and other high-impact actions ask first.</span>
        </div>

        <div className="assistant-messages" ref={listRef} aria-live="polite">
          {!messages.length ? (
            <div className="assistant-welcome">
              <span className="assistant-welcome-mark"><Sparkles size={24} /></span>
              <h2>{inline ? 'What should your next ad achieve?' : 'What can I take off your plate?'}</h2>
              <p>{inline ? 'Describe your business, offer, audience, location and budget. I can research, find campaigns and AdSets, fill setup, and help manage ads. Nothing launches without your approval. Selected files stay on your device until you click Prepare review.' : 'I can work with your connected accounts, brand profiles, schedule, post history, and automations. Ask for current research and I’ll browse the web too.'}</p>
              <div className="assistant-suggestions">
                {inline ? <>
                  <button type="button" onClick={() => quickPrompt('Help me prepare an ad for my business. Ask me for any missing details before creating a draft.')}>Plan a new campaign <span>↗</span></button>
                  <button type="button" onClick={() => quickPrompt('List my Meta campaigns and AdSets so I can add a new creative without changing the existing audience or budget.')}>Use an existing AdSet <span>↗</span></button>
                  <button type="button" onClick={() => quickPrompt('Review my Meta ad drafts and live campaigns. Show details before proposing any changes.')}>Review and manage ads <span>↗</span></button>
                </> : <>
                <button type="button" onClick={() => quickPrompt('Write a caption for this post: ')}>Draft a caption <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('What posts are scheduled next?')}>Check my schedule <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('Find recent research and references for a social campaign about…')}>Research an idea <span>↗</span></button>
                <button type="button" onClick={() => quickPrompt('Show me any failed posts and what needs attention.')}>Review failed posts <span>↗</span></button>
                </>}
              </div>
            </div>
          ) : messages.map((message) => (
            <article className={`assistant-message assistant-message--${message.role}`} key={message.id}>
              {message.role === 'assistant' && <span className="assistant-message-avatar"><Sparkles size={13} /></span>}
              <div className="assistant-message-body">
                {message.content && <p>{message.content}</p>}
                {message.at && !message.busy ? <time className="assistant-msg-time">{new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time> : null}
                {message.role === 'assistant' ? (
                  <ThoughtLine
                    working={!!message.busy}
                    steps={message.activities?.length ? [] : ['Reading your request', 'Checking your workspace', 'Working on it']}
                    label="Thinking…"
                    doneLabel="Thought for"
                    glyph="sparkle"
                    fontSize={13}
                    breathPeriod={1.6}
                    breathDepth={0.45}
                    settleDuration={350}
                    settleBlur={2}
                    collapsible={!message.activities?.length}
                    collapseOnSettle={!message.activities?.length}
                    showTimer={!message.activities?.length}
                  />
                ) : null}
                {message.activities?.length > 0 && (
                  <div className="assistant-activity-list">
                    {message.activities.map((activity, index) => (
                      <div className={`assistant-activity is-${activity.state}`} key={`${activity.tool}-${index}`}>
                        <CallChip
                          icon={iconForTool(activity.tool)}
                          name={activity.label}
                          argument={String(activity.tool || '').replace(/^driftpost_/, '').replaceAll('_', ' ')}
                          status={activity.state}
                          durationMs={activity.endedAt && activity.startedAt ? activity.endedAt - activity.startedAt : undefined}
                          expectedMs={4000}
                          size={30}
                          radius={9}
                          showTimer
                        />
                      </div>
                    ))}
                  </div>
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
                    <div><ShieldCheck size={15} /><strong>Review and confirm</strong></div>
                    <p>{message.pendingAction.summary}</p>
                    {Array.isArray(message.pendingAction.review) && <div className="assistant-approval-details">
                      {message.pendingAction.review.map((detail, index) => {
                        const fieldKey = String(detail.label || '').toLowerCase().replaceAll(' ', '_');
                        const isEditable = ['daily_budget', 'budget_amount', 'primary_text', 'headline', 'prefilled_message', 'lead_form_question', 'age_min', 'age_max', 'genders', 'launch_status', 'end_time', 'name'].includes(fieldKey);
                        return <div key={index} className={`assistant-approval-row${isEditable ? ' is-editable' : ''}`}>
                          <dt>{String(detail.label || '')}</dt>
                          <dd>
                            {isEditable ? (
                              fieldKey === 'launch_status' ? (
                                <select value={message.pendingAction._edits?.[fieldKey] ?? String(detail.value ?? '')} onChange={(e) => updateMessage(message.id, (item) => ({ ...item, pendingAction: { ...item.pendingAction, _edits: { ...item.pendingAction._edits, [fieldKey]: e.target.value } } }))}>
                                  <option value="ACTIVE">ACTIVE — may spend</option>
                                  <option value="PAUSED">PAUSED — no spending</option>
                                </select>
                              ) : fieldKey === 'genders' ? (
                                <select value={message.pendingAction._edits?.[fieldKey] ?? String(detail.value ?? '')} onChange={(e) => updateMessage(message.id, (item) => ({ ...item, pendingAction: { ...item.pendingAction, _edits: { ...item.pendingAction._edits, [fieldKey]: e.target.value } } }))}>
                                  <option value="all">All</option>
                                  <option value="male">Male</option>
                                  <option value="female">Female</option>
                                </select>
                              ) : (
                                <input
                                  type={['age_min', 'age_max', 'daily_budget', 'budget_amount'].includes(fieldKey) ? 'number' : 'text'}
                                  value={message.pendingAction._edits?.[fieldKey] ?? String(detail.value ?? '')}
                                  onChange={(e) => updateMessage(message.id, (item) => ({ ...item, pendingAction: { ...item.pendingAction, _edits: { ...item.pendingAction._edits, [fieldKey]: e.target.value } } }))}
                                />
                              )
                            ) : (
                              <span>{typeof detail.value === 'object' ? JSON.stringify(detail.value) : String(detail.value ?? '—')}</span>
                            )}
                          </dd>
                        </div>;
                      })}
                    </div>}
                    {message.pendingAction._edits && Object.keys(message.pendingAction._edits).length > 0 && (
                      <p className="assistant-approval-edited">Modified fields will be applied before execution.</p>
                    )}
                    <div className="assistant-approval-actions">
                      <button type="button" className="assistant-approve" disabled={busy} onClick={() => confirmAction(message)}>Confirm action</button>
                      <button type="button" className="assistant-decline" disabled={busy} onClick={() => dismissAction(message)}>Not now</button>
                    </div>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>

        {error && <div className="assistant-error" role="alert">{error}</div>}

        <form className="assistant-composer" onSubmit={submit}>
          {inline ? <input ref={mediaInputRef} type="file" accept="image/*,video/*" hidden onChange={pickAttachedMedia} aria-label="Attach ad image or video" /> : null}
          {attachedMedia ? <div className="assistant-attach-chip"><Paperclip size={13} /><span>{attachedMedia.name}</span><button type="button" aria-label="Remove attached media" onClick={() => setAttachedMedia(null)}><X size={13} /></button></div> : null}
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
    void submit(event);
              }
            }}
            placeholder={inline ? 'Describe your ad: goal, audience, locations, budget, dates and creative…' : 'Ask Driftpost to do something…'}
            aria-label="Message Driftpost assistant"
            maxLength={3000}
            rows={inline ? 3 : 2}
            disabled={busy}
          />
          <div className="assistant-composer-foot">
            {inline ? <button type="button" className="assistant-attach-btn" onClick={() => mediaInputRef.current?.click()} disabled={busy}><Paperclip size={13} /> Attach photo/video</button> : <span><Globe2 size={12} /> Web research available</span>}
            <button type="submit" className="assistant-send-btn" aria-label="Send message" disabled={busy || (!draft.trim() && !attachedMedia)}>
              {busy ? <LoaderCircle size={16} className="assistant-spin" /> : <ArrowUp size={17} />}
            </button>
          </div>
        </form>
      </Panel>
      {!inline && open && <button className="assistant-scrim" type="button" aria-label="Close assistant panel" onClick={() => setOpen(false)} />}
    </>
  );
}
