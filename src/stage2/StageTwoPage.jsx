import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import BrandIcon from '../brand.jsx';
import { api, groupBrands, PLATFORMS } from '../lib.js';
import ProgressSteps from '../ProgressSteps.jsx';
import MediaUploader from './MediaUploader.jsx';
import MediaGallery from './MediaGallery.jsx';
import PromptBuilder from './PromptBuilder.jsx';
import { composeOutput } from './PlatformOutputCard.jsx';
import { logCaptions } from '../history/log.js';
import { readVault, updateVault, vaultFiles } from './mediaVault.js';
import { requestCaptions as fetchCaptions, mapResponse } from './ai.js';
import CrosspostToggle from './CrosspostToggle.jsx';
import OutputContainer from './OutputContainer.jsx';
import ContinueButton from './ContinueButton.jsx';
import PageLoading from '../PageLoading.jsx';
import './stage2.css';
import './stage2-motion.css';
import { WorkspaceNav } from '../workspace/Workspace.jsx';
import { canGenerateCaptions } from '../ai-access.js';
import { captionBrandContext, findSelectedBrand, loadCaptionDraft, readStageSelection, saveCaptionDraft, selectedGroupBrand } from './captionDraftScope.js';
import { captionContextBrandLabel } from './captionContextMetadata.js';

const MediaEditor = lazy(() => import('./MediaEditor.jsx'));

// No answer cache. An earlier version replayed the last answer for 24h on an
// identical prompt, which made Regenerate look broken. Gone for good.

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch { return fallback; }
}
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}
const scopedKey = (key, userId) => `${key}:${userId}`;



export default function StageTwoPage({ session, onBack, onSignOut, onNavigate, onNext, onStep }) {
  const userId = session.user.id;
  const initialSelection = useMemo(() => readStageSelection(userId), [userId]);
  const canUseAi = canGenerateCaptions(session);
  const [connections, setConnections] = useState([]);
  const [connsOk, setConnsOk] = useState(false);
  const [connsError, setConnsError] = useState('');
  const [files, setFiles] = useState([]);
  const [brief, setBrief] = useState(() => load(scopedKey('driftpost-stage2-brief', userId), ''));
  const [tone, setTone] = useState(() => load(scopedKey('driftpost-stage2-tone', userId), 'auto'));
  const [emoji, setEmoji] = useState(() => load(scopedKey('driftpost-stage2-emoji', userId), 'medium'));
  const [length, setLength] = useState(() => load(scopedKey('driftpost-stage2-length', userId), 'medium'));
  const [analysis, setAnalysis] = useState(() => load(scopedKey('driftpost-stage2-analysis', userId), 'fast'));
  const [outputs, setOutputs] = useState(() => loadCaptionDraft(userId, initialSelection));
  const [busy, setBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  const [aiMsgKind, setAiMsgKind] = useState('ok');
  const say = (msg, kind = 'ok') => { setAiMsg(msg); setAiMsgKind(kind); };
  const crosspostKey = scopedKey('driftpost-stage2-crosspost', userId);
  const [crosspost, setCrosspost] = useState(() => initialSelection.crosspost);
  const [editing, setEditing] = useState(-1);
  const [saveTick, setSaveTick] = useState(false);

  useEffect(() => { document.title = 'Stage 2 · Driftpost'; }, []);
  useEffect(() => {
    let live = true;
    setConnsOk(false);
    setConnsError('');
    api('/api/connections', session.access_token)
      .then((d) => { if (live) { setConnections(d.connections || []); setConnsOk(true); } })
      .catch((e) => { if (live) setConnsError(e.message || 'Could not load your accounts. Reload to retry.'); });
    return () => { live = false; };
  }, [session]);

  // Media vault: restore once, save on change.
  const mediaKey = `driftpost-stage2-media:${session.user.id}`;
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    (async () => {
      const list = vaultFiles(await readVault(mediaKey));
      if (list.length) setFiles(list);
    })();
  }, [mediaKey]);
  useEffect(() => {
    // Preserve the YouTube cover (written by Stage 3) across saves.
    void updateVault(mediaKey, (prev) => ({
      ...(prev || {}),
      thumb: prev?.thumb || null,
      coverMap: prev?.coverMap || {},
      files: files.map((f) => ({
        name: f.name,
        type: f.type,
        blob: f.raw,
        musicOriginalRaw: f.musicOriginalRaw instanceof Blob ? f.musicOriginalRaw : null,
        musicTrack: f.musicTrack || null,
      })).filter((f) => f.blob instanceof Blob),
    })).catch(() => {});
  }, [mediaKey, files]);

  useEffect(() => { save(scopedKey('driftpost-stage2-brief', userId), brief); }, [brief, userId]);
  useEffect(() => { save(scopedKey('driftpost-stage2-tone', userId), tone); }, [tone, userId]);
  useEffect(() => { save(scopedKey('driftpost-stage2-emoji', userId), emoji); }, [emoji, userId]);
  useEffect(() => { save(scopedKey('driftpost-stage2-length', userId), length); }, [length, userId]);
  useEffect(() => { save(scopedKey('driftpost-stage2-analysis', userId), analysis); }, [analysis, userId]);

  // Stage 1 selections drive everything here.
  const s1 = initialSelection;
  const brands = useMemo(() => groupBrands(connections), [connections]);
  const brand = findSelectedBrand(brands, s1.brandKey);
  const connById = useMemo(() => Object.fromEntries(connections.map((c) => [c.id, c])), [connections]);
  const platsOf = (ids) => [...new Set((ids || []).map((id) => connById[id]?.platform).filter(Boolean))];
  // A group's stored platform selection (g.platforms) narrows its member
  // platforms. Groups saved before this feature carry no selection and
  // behave as before (all member platforms).
  const groupPlats = (g) => {
    const member = platsOf(g.accountIds);
    const sel = Array.isArray(g.platforms) && g.platforms.length ? g.platforms : member;
    return sel.filter((p) => member.includes(p));
  };

  const basePlatforms = useMemo(() => {
    const order = PLATFORMS.map((p) => p.id);
    let list = [];
    if (s1.type === 'common_brand' && brand) list = Object.keys(brand.map || {});
    else if (s1.type === 'platform_selection') list = s1.platforms || [];
    else if (s1.type === 'create_groups') list = (s1.groups || []).flatMap((g) => groupPlats(g));
    else if (s1.type === 'existing_groups') {
      const g = (s1.groups || []).find((x) => x.id === s1.groupId);
      list = g ? groupPlats(g) : [];
    }
    return order.filter((pid) => list.includes(pid));
  }, [s1, brand, connById]);
  const crosspostOn = crosspost && basePlatforms.includes('instagram') && basePlatforms.includes('facebook');
  // Cross-post ON: Facebook auto-posts via Instagram — hide its card so
  // nobody tunes (or double-posts) it.
  const targetPlatforms = crosspostOn ? basePlatforms.filter((pid) => pid !== 'facebook') : basePlatforms;
  const setCrosspostSaved = (v) => {
    setCrosspost(v);
    save(crosspostKey, !!v);
    saveCaptionDraft(userId, { ...s1, crosspost: !!v }, outputs);
  };
  const selectedCaptionBrand = ['create_groups', 'existing_groups', 'platform_selection'].includes(s1.type)
    ? selectedGroupBrand(s1, brands)
    : brand;
  const brandContext = captionBrandContext(s1, selectedCaptionBrand);
  const brandLabel = brandContext.brand;

  const addFiles = (list) => {
    const room = Math.max(0, 20 - files.length);
    const mapped = list.slice(0, room).map((f) => ({
      raw: f, name: f.name, size: `${(f.size / 1024 / 1024).toFixed(1)} MB`, type: f.type,
    }));
    if (mapped.length) setFiles((fs) => [...fs, ...mapped]);
  };
  const removeAt = (i) => {
    setFiles((fs) => fs.filter((_, j) => j !== i));
    if (editing === i) setEditing(-1);
  };
  const moveFile = (fromIndex, toIndex) => {
    setFiles((fs) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= fs.length || toIndex >= fs.length) return fs;
      const next = [...fs];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  };
  const applyEditAt = (i, outFile) => {
    setFiles((fs) => fs.map((f, j) => (j === i
      ? { raw: outFile, name: outFile.name, size: `${(outFile.size / 1024 / 1024).toFixed(1)} MB`, type: outFile.type }
      : f)));
    setEditing(-1);
  };
  const applyMusicAt = (i, outFile, track) => {
    setFiles((fs) => fs.map((f, j) => j === i
      ? {
        raw: outFile,
        musicOriginalRaw: f.musicOriginalRaw || f.raw,
        musicTrack: track ? { id: track.id, title: track.title, name: track.name, artists: track.artists, mainArtists: track.mainArtists } : f.musicTrack,
        name: outFile.name,
        size: `${(outFile.size / 1024 / 1024).toFixed(1)} MB`,
        type: outFile.type,
      }
      : f));
  };
  const removeMusicAt = (i) => {
    setFiles((fs) => fs.map((f, j) => {
      if (j !== i || !f.musicOriginalRaw) return f;
      const raw = f.musicOriginalRaw;
      return { raw, name: raw.name || f.name.replace(/-with-music\.mp4$/i, ''), size: `${(raw.size / 1024 / 1024).toFixed(1)} MB`, type: raw.type };
    }));
  };
  const requestCaptions = (pid) => {
    if (!connsOk) throw new Error(connsError || 'Wait for your accounts to finish loading.');
    if (s1.type === 'common_brand' && !brand
      || s1.type === 'platform_selection' && s1.brandKey && !selectedCaptionBrand) {
      throw new Error('The selected brand is no longer available for these platforms. Return to Stage 1 and choose it again.');
    }
    return fetchCaptions(session.access_token, {
      brief, ...brandContext, files, tone, emoji, length, analysis, platforms: targetPlatforms,
      ...(pid ? { only: pid } : targetPlatforms.length === 1 ? { only: targetPlatforms[0] } : {}),
    });
  };

  const applyMapped = (mapped, pids) => {
    setOutputs((prev) => {
      const next = { ...prev };
      pids.forEach((pid) => { next[pid] = mapped[pid]; });
      saveCaptionDraft(userId, { ...s1, crosspost }, next);
      return next;
    });
  };

  // Same-tick double clicks slip past state guards — sync ref claims make
  // Generate/Regen fire exactly once (each run also costs AI credits).
  const firing = useRef(new Set());
  const claim = (k) => { if (firing.current.has(k)) return false; firing.current.add(k); return true; };
  const release = (k) => { firing.current.delete(k); };

  const generate = async () => {
    const hasMedia = files.length > 0;
    if (!canUseAi || busy || regen || (!brief.trim() && !(analysis === 'analyze' && hasMedia)) || !targetPlatforms.length || !claim('gen')) return;
    setBusy(true); setAiMsg('');
    try {
      const data = await requestCaptions();
      const mapped = mapResponse(data);
      applyMapped(mapped, targetPlatforms);
      logCaptions({ userId, brand: captionContextBrandLabel(mapped[targetPlatforms[0]], brandLabel), entries: targetPlatforms.map((pid) => ({ platform: pid, text: composeOutput(pid, mapped[pid]) })) });
      const saved = data.captionMemoryStatus === 'saved'
        ? 'All generated captions were saved to your private account memory; reviewed captions will guide future examples.'
        : data.captionMemoryStatus === 'unavailable'
          ? 'Your captions are in local History, but account learning could not confirm a save.'
          : 'Your captions are saved in local History. Opt in to personalisation to save and reuse account examples.';
      const mediaNote = data.videoAnalysisWarning ? ` ${data.videoAnalysisWarning}` : '';
      const styleNote = data.captionQualityWarnings?.length ? ' The AI still used generic wording after rewriting. Edit the draft before posting.' : '';
      say(`Done — review each platform card below. ${saved}${mediaNote}${styleNote}`, data.captionMemoryStatus === 'unavailable' ? 'err' : data.videoAnalysisWarning || styleNote ? 'warn' : 'ok');
    } catch (e) {
      say(e.message || 'Generation failed.', 'err');
    } finally {
      release('gen');
      setBusy(false);
    }
  };

  // Per-card regenerate: same prompt, ONE card from the server (fast), only
  // that card changes. An empty answer keeps the old card, never wipes it.
  const [regen, setRegen] = useState('');
  const regenOne = async (pid) => {
    const hasMedia = files.length > 0;
    if (!canUseAi || busy || regen || (!brief.trim() && !(analysis === 'analyze' && hasMedia)) || !claim(`regen:${pid}`)) return;
    setRegen(pid); setAiMsg('');
    try {
      const data = await requestCaptions(pid);
      const mapped = mapResponse(data);
      applyMapped(mapped, [pid]);
      logCaptions({ userId, brand: captionContextBrandLabel(mapped[pid], brandLabel), entries: [{ platform: pid, text: composeOutput(pid, mapped[pid]) }] });
      const saved = data.captionMemoryStatus === 'saved'
        ? 'Saved to your account memory.'
        : data.captionMemoryStatus === 'unavailable'
          ? 'Account memory could not confirm the save.'
          : 'Saved in local History; personalisation memory is off.';
      const styleNote = data.captionQualityWarnings?.length ? ' The AI still used generic wording after rewriting. Edit the draft before posting.' : '';
      say(`Regenerated ${pid} — review the card. ${saved}${styleNote}`, data.captionMemoryStatus === 'unavailable' ? 'err' : styleNote ? 'warn' : 'ok');
    } catch (e) {
      say(e.message || 'Regeneration failed.', 'err');
    } finally {
      release(`regen:${pid}`);
      setRegen('');
    }
  };

  const saveOutput = (pid, values) => {
    setOutputs((o) => { const n = { ...o, [pid]: { ...values, _brandContext: o[pid]?._brandContext ?? null } }; saveCaptionDraft(userId, { ...s1, crosspost }, n); return n; });
  };

  const hasOutputs = targetPlatforms.some((pid) => {
    const v = outputs[pid] || {};
    return Object.entries(v).some(([key, x]) => key !== '_brandContext' && String(x || '').trim());
  });
  const hasVideo = files.some((f) => (f?.type || f?.raw?.type || '').startsWith('video/'));
  const needsVideo = targetPlatforms.includes('youtube');
  const needsMedia = targetPlatforms.includes('instagram');
  const canContinue = needsVideo
    ? hasVideo
    : needsMedia
      ? files.length > 0
      : (files.length > 0 || hasOutputs);
  const continueHint = needsVideo && !hasVideo
    ? 'Add a video for YouTube to continue'
    : needsMedia && !files.length
      ? 'Add a photo or video for Instagram to continue'
      : 'Add media or generate content to continue';
  const cont = () => {
    save('driftpost-stage2-done', true);
    setSaveTick(true);
    setTimeout(() => setSaveTick(false), 1600);
    if (onNext) onNext();
  };

  useEffect(() => {
    if (editing < 0) return;
    const onPop = () => setEditing(-1);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [editing]);

  const openEditor = (idx) => {
    try { window.history.pushState({ driftpostEditor: idx }, ''); } catch {}
    setEditing(idx);
  };

  if (editing >= 0 && files[editing]) {
    return (
      <div className="stage2 stage2-editor-route">
        <Suspense fallback={<PageLoading label="Loading media editor…" />}>
          <MediaEditor
            key={editing}
            entry={files[editing]}
            token={session.access_token}
            onClose={() => setEditing(-1)}
            onApply={(f) => applyEditAt(editing, f)}
            onApplyMusic={(f, track) => applyMusicAt(editing, f, track)}
            onRemoveMusic={() => removeMusicAt(editing)}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="stage2">
      {onNavigate && <WorkspaceNav page="create" onNavigate={onNavigate} email={session.user?.email} user={session.user} onSignOut={onSignOut} />}
      <div className="stage2-in">
        <div className="s2-top">
          <button type="button" className="s2-back" onClick={onBack}>← Stage 1</button>
        </div>
        <header className="s2-head">
          <span className="s2-badge">Stage 2 of 3</span>
          <h1>Build your post</h1>
          <p>{canUseAi ? 'Add media and write a prompt for platform-ready drafts.' : 'Add media and prepare a draft for each platform.'}</p>
        </header>
        <ProgressSteps current={2} onStep={onStep} />
        <section className="s2-route-summary" aria-label="Post preparation summary">
          <span className="s2-route-mark">{files.length.toString().padStart(2, '0')}</span>
          <div><b>{files.length ? `${files.length} media item${files.length === 1 ? '' : 's'} added` : 'Start with your media'}</b>
            <small>{targetPlatforms.length} destination{targetPlatforms.length === 1 ? '' : 's'} · {canUseAi ? 'AI-assisted drafts available' : 'Write platform drafts directly'}</small></div>
          <div className="s2-route-platforms">{targetPlatforms.map((pid) => <span key={pid} title={PLATFORMS.find((p) => p.id === pid)?.name || pid}><BrandIcon id={pid} size={16} /></span>)}</div>
        </section>

        <div className="s2-composer-layout">
          <div className="s2-composer-media">
        <section className="s2-sec" aria-label="Add media">
          <div className="s2-sec-head">
            <h2>Add media</h2>
            <span className="s2-count">{files.length}/20</span>
          </div>
          <p className="sub">Images or video — shown on every selected platform. Tap Edit on a photo or video to crop it.</p>
          <MediaUploader count={files.length} onFiles={addFiles} canUseAi={canUseAi} />
          <MediaGallery files={files} onRemove={removeAt} onEdit={openEditor} onMove={moveFile} />
        </section>
          </div>

          <div className="s2-composer-writing">
        <section className="s2-sec" aria-label={canUseAi ? 'Write prompt' : 'Write content'}>
          <h2>{canUseAi ? 'Write prompt' : 'Write your content'}</h2>
          {canUseAi ? <>
          <p className="sub">Tell AI what to create for @example. Add your audience, goal and any facts it should use; each platform gets its own version.</p>
          <p className="sub">{!connsOk ? 'Waiting for account context before generating.' : brandLabel
            ? `Selected brand for the next request: ${brandLabel}. Actual context used is shown on each generated card.`
            : 'No single saved brand matched these destinations. The server may resolve a brand from your brief; actual context used is shown on each generated card.'}</p>
          {connsError && <p className="s2-msg err" role="alert">{connsError}</p>}
          <PromptBuilder
            brief={brief} setBrief={setBrief}
            tone={tone} setTone={setTone} emoji={emoji} setEmoji={setEmoji} length={length} setLength={setLength}
            busy={busy} analysis={analysis} setAnalysis={setAnalysis}
            canGenerate={connsOk && (!!brief.trim() || (analysis === 'analyze' && files.length > 0)) && !!targetPlatforms.length} onGenerate={generate}
          />
          </> : <p className="sub">Edit each platform draft below, or continue with your own prepared captions.</p>}
          {!targetPlatforms.length && (
            <p className="s2-msg err">No platforms from Stage 1 — go back and finish Stage 1 first.</p>
          )}
          {busy && (
            <div className="s2-status" aria-live="polite">
              <div className="s2-bar"><i /></div>
              <span>{analysis === 'analyze'
                ? files.some((f) => f.raw?.type?.startsWith('video/')) ? 'Analyzing media and transcribing video audio… This can take longer.' : 'Analyzing your photos and writing captions…'
                : 'Writing captions…'}</span>
            </div>
          )}
          {!busy && aiMsg && (
            <p className={`s2-msg ${aiMsgKind === 'err' ? 'err' : aiMsgKind === 'warn' ? 'warn' : 'ok'}`} role={aiMsgKind === 'err' ? 'alert' : 'status'}>{aiMsg}</p>
          )}
        </section>

        {basePlatforms.includes('instagram') && basePlatforms.includes('facebook') && (
          <CrosspostToggle on={crosspostOn} onChange={setCrosspostSaved} />
        )}

        {targetPlatforms.length > 0 && (
          <section className="s2-sec" aria-label={canUseAi ? 'AI output' : 'Platform drafts'}>
            <div className="s2-sec-head">
              <h2>{canUseAi ? 'AI output' : 'Platform drafts'}</h2>
              <span className="s2-count">{targetPlatforms.length} platform{targetPlatforms.length === 1 ? '' : 's'}</span>
            </div>
            <p className="sub">Different output per platform — only the ones you selected in Stage 1.{crosspostOn ? ' Facebook hides here: it auto-posts through Instagram cross-post.' : ''}</p>
            {!hasOutputs && !busy && <p className="s2-msg ok">{canUseAi ? "Nothing here yet - write a prompt above and press Generate Content." : "Use Edit on a platform card to add your post text."}</p>}
            <OutputContainer platforms={targetPlatforms} outputs={outputs} onSave={saveOutput} regen={regen} onRegen={canUseAi ? regenOne : undefined} busy={busy || !connsOk} />
          </section>
        )}
          </div>
        </div>
      </div>
      <ContinueButton disabled={!canContinue} saved={saveTick} hint={continueHint} onClick={cont} />
    </div>
  );
}
