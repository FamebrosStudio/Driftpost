import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Instagram,
  Layers,
  Link2,
  Loader2,
  MapPin,
  Megaphone,
  MessageCircle,
  Pencil,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, apiRequestUrl } from '../lib.js';
import MetaAdsLocationMap from './MetaAdsLocationMap.jsx';
import AssistantDock from './AssistantDock.jsx';
import { buildMetaAdsPageContext, campaignReview, localTime, metaAdsStorageKey, preserveReviewEdits, sanitizeMetaAdsDraft } from './metaAdsAssistantContext.js';
import './meta-ads.css';

function toLocalDateTimeInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultSchedule() {
  const start = new Date(Date.now() + 30 * 60 * 1000);
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
  return {
    start: toLocalDateTimeInput(start),
    end: toLocalDateTimeInput(end),
  };
}

const PLACEMENT_OPTIONS = [
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'reels', label: 'IG & FB Reels' },
];

const OBJECTIVE_OPTIONS = [
  { id: 'OUTCOME_ENGAGEMENT', label: 'Engagement', badge: 'Max Conversations' },
  { id: 'OUTCOME_AWARENESS', label: 'Awareness', badge: 'Max Reach' },
  { id: 'OUTCOME_LEADS', label: 'Leads', badge: 'Instant Form / Chat' },
];

function objectiveLabel(obj) {
  if (obj === 'OUTCOME_AWARENESS') return 'Awareness';
  if (obj === 'OUTCOME_LEADS') return 'Leads';
  return 'Engagement';
}

function destLabel(dest, obj) {
  if (obj === 'OUTCOME_AWARENESS' || dest === 'none') return 'Max Reach';
  if (dest === 'lead_form') return 'Instant Lead Form';
  if (dest === 'instagram') return 'Instagram DM';
  return 'WhatsApp';
}

export default function MetaAdsAutomationPanel({ session, onNavigate }) {
  const token = session?.access_token || '';
  const accountSelectionKey = `driftpost-meta-ads-account:${session?.user?.id || 'default'}`;
  const fileInputRef = useRef(null);
  const accountSelectionTouchedRef = useRef(false);
  const preparingRef = useRef(false);
  const publishingRef = useRef(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [reselectUpload, setReselectUpload] = useState('');
  const setupKey = metaAdsStorageKey(session?.user?.id);
  const restoredSetupRef = useRef(false);
  const requestedParentRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [connections, setConnections] = useState([]);
  const [adAccounts, setAdAccounts] = useState([]);
  const [pages, setPages] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [partnershipStatus, setPartnershipStatus] = useState(null);

  // Minimal manual inputs
  const [createMode, setCreateMode] = useState('new'); // new | existing campaign/adset | new AdSet under existing campaign
  const [objective, setObjective] = useState('OUTCOME_ENGAGEMENT');
  const [targetParentAdset, setTargetParentAdset] = useState(null);
  const [existingCampaigns, setExistingCampaigns] = useState([]);
  const [existingAdsets, setExistingAdsets] = useState([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [loadingAdsets, setLoadingAdsets] = useState(false);
  const [selectedAdsetId, setSelectedAdsetId] = useState('');
  const [adAccountId, setAdAccountId] = useState(() => {
    try { return localStorage.getItem(accountSelectionKey) || ''; } catch { return ''; }
  });
  const [pageId, setPageId] = useState('');
  const [conversationPlatform, setConversationPlatform] = useState('whatsapp');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [locations, setLocations] = useState([]);
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [dailyBudget, setDailyBudget] = useState('500');
  const [{ start: startTime, end: endTime }, setSchedule] = useState(defaultSchedule);
  const [adNote, setAdNote] = useState('');
  const [mediaSource, setMediaSource] = useState('upload'); // 'upload' | 'existing'
  const [existingVideoUrl, setExistingVideoUrl] = useState('');
  const [partnershipAdCode, setPartnershipAdCode] = useState('');
  const [recentPosts, setRecentPosts] = useState([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [mediaFile, setMediaFile] = useState(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState('');

  // Pipeline states
  const [preparing, setPreparing] = useState(false);
  const [prepareStage, setPrepareStage] = useState('');
  const [reviewCampaign, setReviewCampaign] = useState(null);
  const [publishingId, setPublishingId] = useState('');
  const [pausingId, setPausingId] = useState('');
  const [editingPublishedId, setEditingPublishedId] = useState('');
  const [showAllCampaigns, setShowAllCampaigns] = useState(false);
  const [liveEditForm, setLiveEditForm] = useState(null);

  // Editable approval fields
  const [editAdAccountId, setEditAdAccountId] = useState('');
  const [editPrimaryText, setEditPrimaryText] = useState('');
  const [editHeadline, setEditHeadline] = useState('');
  const [editPrefilled, setEditPrefilled] = useState('');
  const [editLeadQuestion, setEditLeadQuestion] = useState('');
  const [editAgeMin, setEditAgeMin] = useState(21);
  const [editAgeMax, setEditAgeMax] = useState(55);
  const [editGender, setEditGender] = useState('all');
  const [editInterests, setEditInterests] = useState([]);
  const [interestInput, setInterestInput] = useState('');
  const [addingInterest, setAddingInterest] = useState(false);
  const [editPlacements, setEditPlacements] = useState(['instagram', 'facebook', 'reels']);
  const [editLaunchStatus, setEditLaunchStatus] = useState('ACTIVE');
  const [regenInstruction, setRegenInstruction] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  const selectedAdAccount = useMemo(
    () => adAccounts.find((a) => a.id === adAccountId) || null,
    [adAccounts, adAccountId]
  );
  const selectedPage = useMemo(
    () => pages.find((p) => p.id === pageId) || null,
    [pages, pageId]
  );
  const campaignAdsets = useMemo(
    () => existingAdsets.filter((adset) => adset.campaign_id === selectedCampaignId),
    [existingAdsets, selectedCampaignId]
  );
  const selectedExistingAdset = useMemo(
    () => existingAdsets.find((adset) => adset.id === selectedAdsetId) || null,
    [existingAdsets, selectedAdsetId]
  );
  const selectedExistingCampaign = useMemo(
    () => existingCampaigns.find((campaign) => campaign.id === selectedCampaignId) || null,
    [existingCampaigns, selectedCampaignId]
  );
  const campaignBudgetManaged = Boolean(selectedExistingCampaign?.daily_budget || selectedExistingCampaign?.lifetime_budget);
  const isNewAdsetReview = Boolean(reviewCampaign?.media_analysis?.create_adset_under_existing_campaign);
  const isExistingMode = createMode !== 'new';

  const hydrateReview = useCallback((camp) => {
    setReviewCampaign(camp);
    if (!camp) return;
    setEditAdAccountId(camp.ad_account_id || '');
    setEditPrimaryText(camp.primary_text || '');
    setEditHeadline(camp.headline || '');
    setEditPrefilled(camp.prefilled_message || '');
    setEditLeadQuestion(camp.targeting?.lead_form_question || '');
    setEditAgeMin(Number(camp.targeting?.age_min) || 21);
    setEditAgeMax(Number(camp.targeting?.age_max) || 55);
    setEditGender(camp.targeting?.genders || 'all');
    setEditInterests(Array.isArray(camp.targeting?.interests) ? camp.targeting.interests : []);
    setEditPlacements(
      Array.isArray(camp.targeting?.placements) && camp.targeting.placements.length
        ? camp.targeting.placements
        : camp.conversation_platform === 'instagram'
          ? ['instagram', 'reels']
          : ['instagram', 'facebook', 'reels']
    );
    setEditLaunchStatus(camp.launch_status === 'PAUSED' ? 'PAUSED' : 'ACTIVE');
  }, []);

  const handleRegenerateAi = async () => {
    if (!reviewCampaign || regenerating) return;
    setRegenerating(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(apiRequestUrl(`/api/automations/meta-ads/${encodeURIComponent(reviewCampaign.id)}/regenerate`), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ instruction: regenInstruction.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not regenerate AI ad copy.');
      if (data.campaign) {
        hydrateReview(data.campaign);
        setCampaigns((prev) => prev.map((c) => (c.id === data.campaign.id ? data.campaign : c)));
        setNotice('AI regenerated fresh ad copy based on your creative.');
      }
    } catch (e) {
      setError(e.message || 'Could not regenerate AI ad copy.');
    } finally {
      setRegenerating(false);
    }
  };

  const loadStatus = useCallback(async ({ silent = false, preserveError = false } = {}) => {
    if (!token) return;
    if (!silent) setLoading(true);
    if (!preserveError) setError('');
    try {
      const data = await api('/api/automations/meta-ads', token);
      setConnected(Boolean(data.connected));
      setConnections(data.connections || []);
      const accs = data.ad_accounts || [];
      const pgs = data.pages || [];
      const camps = data.campaigns || [];
      setAdAccounts(accs);
      setPages(pgs);
      setCampaigns(camps);
      if (data.asset_error && !preserveError) setError(data.asset_error);

      setAdAccountId((prev) => {
        let stored = '';
        try { stored = localStorage.getItem(accountSelectionKey) || ''; } catch {}
        const preferred = prev || stored;
        if (preferred && accs.some((a) => a.id === preferred)) return preferred;
        // Do not silently jump to another account after a deliberate selection
        // becomes unavailable; let the user choose from the refreshed list.
        if (accountSelectionTouchedRef.current) return '';
        const fundedProfile = accs.find((a) => a.has_funding && a.scope === 'profile');
        const fundedPortfolio = accs.find((a) => a.has_funding && a.scope === 'portfolio');
        const activeAcc = fundedProfile || fundedPortfolio || accs.find((a) => a.account_status === 1) || accs[0];
        return activeAcc?.id || '';
      });
      setPageId((prev) => {
        if (prev && pgs.some((p) => p.id === prev)) return prev;
        return pgs[0]?.id || '';
      });

      if (!silent) {
        const pending = camps.find((c) => c.status === 'pending_approval');
        if (pending) hydrateReview(pending);
      }
    } catch (e) {
      if (!preserveError) setError(e.message || 'Could not load Meta Ad Automation.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token, hydrateReview, accountSelectionKey]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!adAccountId || !adAccounts.some((account) => account.id === adAccountId)) return;
    try { localStorage.setItem(accountSelectionKey, adAccountId); } catch {}
  }, [accountSelectionKey, adAccountId, adAccounts]);

  const selectAdAccount = (nextId) => {
    accountSelectionTouchedRef.current = true;
    setAdAccountId(nextId);
    try {
      if (nextId) localStorage.setItem(accountSelectionKey, nextId);
      else localStorage.removeItem(accountSelectionKey);
    } catch {}
  };

  useEffect(() => {
    if (!isExistingMode || !adAccountId || !token) return undefined;
    let active = true;
    setLoadingAdsets(true);
    setExistingCampaigns([]);
    setExistingAdsets([]);
    const accountQuery = `ad_account_id=${encodeURIComponent(adAccountId)}`;
    Promise.all([
      api(`/api/automations/meta-ads/campaigns?${accountQuery}`, token),
      api(`/api/automations/meta-ads/adsets?${accountQuery}`, token),
    ])
      .then(([campaignData, adsetData]) => {
        if (!active) return;
        const campaigns = campaignData.campaigns || [];
        const adsets = adsetData.adsets || [];
        setExistingCampaigns(campaigns);
        setExistingAdsets(adsets);
        const requested = requestedParentRef.current;
        requestedParentRef.current = null;
        const requestedCampaignId = requested?.existing_campaign_id;
        const campaignId = requestedCampaignId
          ? campaigns.some((item) => item.id === requestedCampaignId) ? requestedCampaignId : ''
          : ['existing_campaign', 'new_adset'].includes(createMode)
            ? ''
            : campaigns.find((campaign) => adsets.some((adset) => adset.campaign_id === campaign.id))?.id
              || campaigns[0]?.id
              || '';
        const firstAdset = adsets.find((adset) => adset.id === requested?.existing_adset_id) || null;
        setSelectedCampaignId(campaignId);
        setSelectedAdsetId(firstAdset?.id || '');
        if (createMode !== 'new_adset') setPageId(firstAdset?.page_id || '');
        if (createMode === 'new_adset') {
          const campaign = campaigns.find((item) => item.id === campaignId);
          if (OBJECTIVE_OPTIONS.some((item) => item.id === campaign?.objective)) setObjective(campaign.objective);
        }
      })
      .catch((e) => {
        if (active) setError(e.message || 'Could not load existing Meta AdSets.');
      })
      .finally(() => {
        if (active) setLoadingAdsets(false);
      });
    return () => { active = false; };
  }, [isExistingMode, adAccountId, token, createMode]);

  useEffect(() => {
    setWhatsappNumber(selectedPage?.whatsapp_number || '');
  }, [selectedPage?.id, selectedPage?.whatsapp_number]);

  useEffect(() => {
    return () => {
      if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    };
  }, [mediaPreviewUrl]);

  const checkPartnershipAccess = async () => {
    if (!connected || !pageId) return setError('Select a Page before checking collaboration-ad access.');
    setError(''); setNotice('');
    try {
      const data = await api(`/api/automations/meta-ads/partnership-status?page_id=${encodeURIComponent(pageId)}`, token);
      setPartnershipStatus(data);
      setNotice(data.ready ? 'Collaboration-ad access is ready for this Page. The Reel must still be eligible for the selected brand.' : 'Collaboration-ad access is incomplete. Use Enable collaboration ads, then check again.');
    } catch (e) {
      setPartnershipStatus(null);
      setError(e.message || 'Could not check collaboration-ad access.');
    }
  };
  const connectMetaAds = async (partnershipAds = false) => {
    setError('');
    try {
      const data = await api('/api/oauth/meta-ads/start', token, { method: 'POST', body: { partnership_ads: partnershipAds === true } });
      if (data?.url) window.location.assign(data.url);
    } catch (e) {
      setError(e.message || 'Could not start Meta Ads connection.');
    }
  };

  const handleFilePick = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      setError('Upload an image, video, or IG/FB Reel file.');
      return;
    }
    setError('');
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setMediaFile(file);
    setMediaPreviewUrl(URL.createObjectURL(file));
  };

  const loadRecentPosts = async () => {
    if (!pageId || loadingPosts) return;
    setLoadingPosts(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page_id: pageId,
        instagram_actor_id: selectedPage?.instagram_actor_id || '',
      });
      const data = await api(`/api/automations/meta-ads/posts?${qs}`, token);
      setRecentPosts(data.posts || []);
      if (!data.posts?.length) {
        setNotice('No recent Reels/Videos returned for this Page. You can still paste any Instagram or Facebook video link directly.');
      }
    } catch (e) {
      setError(e.message || 'Could not load recent Reels/Videos.');
    } finally {
      setLoadingPosts(false);
    }
  };

  const handlePrepare = async (e) => {
    e.preventDefault();
    if (preparingRef.current) return;
    setError('');
    setNotice('');

    if (mediaSource === 'existing') {
      if (!existingVideoUrl.trim()) return setError('Paste an existing Instagram or Facebook video/reel link first.');
    } else if (!mediaFile) {
      return setError('Add an image, video, or Reel first.');
    }

    // Fast path: Add new Ad directly inside an existing Meta AdSet (inherits everything!)
    if (targetParentAdset) {
      preparingRef.current = true;
      setPreparing(true);
      setPrepareStage('Analyzing new creative for existing AdSet…');
      try {
        const form = new FormData();
        if (mediaSource === 'existing') { form.append('existing_video_url', existingVideoUrl.trim()); if (partnershipAdCode.trim()) form.append('partnership_ad_code', partnershipAdCode.trim()); }
        else form.append('media', mediaFile);
        if (adNote.trim()) form.append('ad_note', adNote.trim());

        const res = await fetch(apiRequestUrl(`/api/automations/meta-ads/${encodeURIComponent(targetParentAdset.id)}/add-ad`), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Preparation failed (${res.status})`);
        if (data.campaign) {
          setCampaigns((prev) => [data.campaign, ...prev.filter((c) => c.id !== data.campaign.id)]);
          hydrateReview(data.campaign);
          setTargetParentAdset(null);
          setNotice('New Ad prepared for your existing AdSet. Review and click Approve to add it directly inside Meta.');
        }
      } catch (err) {
        setError(err.message || 'Could not prepare new Ad for AdSet.');
      } finally {
        preparingRef.current = false;
        setPreparing(false);
        setPrepareStage('');
      }
      return;
    }

    // Fast path 2: User picked ANY existing Meta AdSet from dropdown -> only change media!
    if (createMode !== 'new' && createMode !== 'new_adset') {
      const chosenAdset = existingAdsets.find((s) => s.id === selectedAdsetId);
      if (!chosenAdset) return setError('Select an existing Meta AdSet first.');
      const resolvedPageId = chosenAdset.page_id || pageId;
      const resolvedPage = pages.find((p) => p.id === resolvedPageId) || null;
      if (!resolvedPageId) return setError('Select a Facebook Page for this AdSet.');

      preparingRef.current = true;
      setPreparing(true);
      setPrepareStage('Analyzing new media for your selected Meta AdSet…');
      try {
        const form = new FormData();
        if (mediaSource === 'existing') { form.append('existing_video_url', existingVideoUrl.trim()); if (partnershipAdCode.trim()) form.append('partnership_ad_code', partnershipAdCode.trim()); }
        else form.append('media', mediaFile);
        form.append('ad_account_id', adAccountId);
        form.append('ad_account_name', selectedAdAccount?.name || '');
        form.append('currency', selectedAdAccount?.currency || 'INR');
        form.append('meta_adset_id', chosenAdset.id);
        form.append('meta_adset_name', chosenAdset.name);
        form.append('meta_campaign_id', chosenAdset.campaign_id || '');
        form.append('objective', chosenAdset.objective || 'OUTCOME_ENGAGEMENT');
        form.append('destination_type', chosenAdset.destination_type || '');
        form.append('page_id', resolvedPageId);
        form.append('page_name', resolvedPage?.name || '');
        form.append('instagram_actor_id', resolvedPage?.instagram_actor_id || '');
        form.append('whatsapp_number', chosenAdset.whatsapp_number || resolvedPage?.whatsapp_number || '');
        if (chosenAdset.daily_budget) form.append('budget_amount', String(chosenAdset.daily_budget / 100));
        if (adNote.trim()) form.append('ad_note', adNote.trim());

        const res = await fetch(apiRequestUrl('/api/automations/meta-ads/prepare-in-adset'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Preparation failed (${res.status})`);
        if (data.campaign) {
          setCampaigns((prev) => [data.campaign, ...prev.filter((c) => c.id !== data.campaign.id)]);
          hydrateReview(data.campaign);
          setNotice(`New Ad prepared inside AdSet "${chosenAdset.name}". Review & approve to publish directly into it.`);
        }
      } catch (err) {
        setError(err.message || 'Could not prepare new Ad in selected AdSet.');
      } finally {
        preparingRef.current = false;
        setPreparing(false);
        setPrepareStage('');
      }
      return;
    }

    if (!adAccountId) return setError('Select a Meta Ad Account.');
    if (createMode === 'new_adset' && !selectedCampaignId) return setError('Select the exact existing campaign for the new AdSet.');
    if (!pageId) return setError('Select a Facebook Page.');
    if (objective !== 'OUTCOME_AWARENESS' && conversationPlatform === 'instagram' && !selectedPage?.instagram_actor_id) {
      return setError('Selected Page has no linked Instagram account. Choose a Page with Instagram linked or pick WhatsApp.');
    }
    if (!locations.length) return setError('Add at least one audience location on the map.');
    if (locations.length > 20) return setError('Select no more than 20 audience locations.');
    const numericBudget = Number(dailyBudget);
    if (!(createMode === 'new_adset' && campaignBudgetManaged) && (!numericBudget || numericBudget <= 0)) return setError('Enter a valid daily budget.');
    if (!(createMode === 'new_adset' && campaignBudgetManaged) && selectedAdAccount?.min_daily_budget && numericBudget < selectedAdAccount.min_daily_budget) {
      return setError(
        `Daily budget must be at least ${selectedAdAccount.currency} ${Math.ceil(selectedAdAccount.min_daily_budget)} for this Ad Account.`
      );
    }
    const parsedStart = new Date(startTime);
    const parsedEnd = new Date(endTime);
    if (!startTime || !endTime || Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
      return setError('Select valid start and end dates/times.');
    }
    if (parsedEnd.getTime() <= parsedStart.getTime() + 60 * 60 * 1000) {
      return setError('End time must be at least 1 hour after start time.');
    }

    preparingRef.current = true;
    setPreparing(true);
    setPrepareStage('Analyzing media & searching Meta Ad Library…');
    try {
      const form = new FormData();
      if (mediaSource === 'existing') {
        form.append('existing_video_url', existingVideoUrl.trim());
        if (partnershipAdCode.trim()) form.append('partnership_ad_code', partnershipAdCode.trim());
      } else {
        form.append('media', mediaFile);
      }
      form.append('objective', objective);
      form.append('conversation_platform', objective === 'OUTCOME_AWARENESS' ? 'none' : conversationPlatform);
      form.append('ad_account_id', adAccountId);
      form.append('ad_account_name', selectedAdAccount?.name || '');
      form.append('currency', selectedAdAccount?.currency || 'INR');
      form.append('page_id', pageId);
      form.append('page_name', selectedPage?.name || '');
      form.append('instagram_actor_id', selectedPage?.instagram_actor_id || '');
      if (createMode === 'new_adset') form.append('create_adset_under_campaign', selectedCampaignId);
      form.append('whatsapp_number', whatsappNumber.trim());
      form.append('locations', JSON.stringify(locations.map(({ label, lat, lng, radius_km, country_code }) => ({
        label: String(label || '').slice(0, 180),
        lat: Number(lat),
        lng: Number(lng),
        radius_km: Number(radius_km),
        country_code: String(country_code || '').toUpperCase(),
      }))));
      form.append('location', locations.map((item) => item.label).join('; ').slice(0, 1600));
      form.append('budget_amount', String(dailyBudget));
      form.append('start_time', new Date(startTime).toISOString());
      form.append('end_time', new Date(endTime).toISOString());
      if (adNote.trim()) form.append('ad_note', adNote.trim());

      const res = await fetch(apiRequestUrl('/api/automations/meta-ads/prepare'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Preparation failed (${res.status})`);

      if (data.campaign) {
        setCampaigns((prev) => [data.campaign, ...prev.filter((c) => c.id !== data.campaign.id)]);
        hydrateReview(data.campaign);
        setNotice('Ad ready for your approval. Review targeting, copy, and pre-filled message before launching.');
      }
    } catch (err) {
      setError(err.message || 'Could not prepare ad.');
    } finally {
      preparingRef.current = false;
      setPreparing(false);
      setPrepareStage('');
    }
  };

  const handleApproveAndPublish = async () => {
    if (!reviewCampaign || publishingRef.current) return;
    publishingRef.current = true;
    setPublishingId(reviewCampaign.id);
    setError('');
    setNotice('');
    try {
      const chosenAcc = adAccounts.find((a) => a.id === editAdAccountId);
      const data = await api(`/api/automations/meta-ads/${encodeURIComponent(reviewCampaign.id)}/approve`, token, {
        method: 'POST',
        body: JSON.stringify({
          ad_account_id: editAdAccountId || reviewCampaign.ad_account_id,
          ad_account_name: chosenAcc?.name || reviewCampaign.ad_account_name,
          currency: chosenAcc?.currency || reviewCampaign.currency,
          primary_text: editPrimaryText,
          headline: editHeadline,
          prefilled_message: editPrefilled,
          lead_form_question: editLeadQuestion,
          age_min: Number(editAgeMin),
          age_max: Number(editAgeMax),
          genders: editGender,
          interests: (Array.isArray(editInterests) ? editInterests : [])
            .filter((i) => i?.id && i?.name)
            .map((i) => ({ id: String(i.id), name: String(i.name) })),
          placements: editPlacements,
          launch_status: editLaunchStatus,
        }),
      });
      if (data.campaign) {
        setCampaigns((prev) => prev.map((c) => (c.id === data.campaign.id ? data.campaign : c)));
        setReviewCampaign(null);
        const isNewAdset = Boolean(data.campaign.media_analysis?.create_adset_under_existing_campaign);
        const isExistingAdset = Boolean(data.campaign.media_analysis?.use_existing_adset || data.campaign.parent_campaign_row_id);
        const delivery = data.campaign.launch_status === 'PAUSED' ? 'created paused' : 'published live';
        setNotice(isNewAdset
          ? `New AdSet and ad ${delivery} under existing campaign "${data.campaign.media_analysis.parent_campaign_name || data.campaign.meta_campaign_id}". AdSet ID: ${data.campaign.meta_adset_id}`
          : isExistingAdset
            ? `New ad ${delivery} in the selected existing AdSet. AdSet ID: ${data.campaign.meta_adset_id}`
            : data.campaign.launch_status === 'PAUSED'
              ? `Campaign created in Meta Ads Manager (Paused). Campaign ID: ${data.campaign.meta_campaign_id}`
              : `Campaign published live to Meta Ads Manager! Campaign ID: ${data.campaign.meta_campaign_id}`);
      }
    } catch (err) {
      setError(err.message || 'Meta rejected the ad launch. Fix the issue and retry.');
      void loadStatus({ silent: true, preserveError: true });
    } finally {
      publishingRef.current = false;
      setPublishingId('');
    }
  };

  const handleRejectDraft = async (id) => {
    setError('');
    try {
      await api(`/api/automations/meta-ads/${encodeURIComponent(id)}/reject`, token, { method: 'POST' });
      setCampaigns((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'rejected' } : c)));
      if (reviewCampaign?.id === id) setReviewCampaign(null);
      setNotice('Draft discarded.');
    } catch (err) {
      setError(err.message || 'Could not discard draft.');
    }
  };

  const handlePauseLive = async (id) => {
    if (pausingId) return;
    setPausingId(id);
    setError('');
    try {
      const data = await api(`/api/automations/meta-ads/${encodeURIComponent(id)}/pause`, token, { method: 'POST' });
      if (data.campaign) {
        setCampaigns((prev) => prev.map((c) => (c.id === id ? data.campaign : c)));
        setNotice('Campaign paused in Meta Ads Manager.');
      }
    } catch (err) {
      setError(err.message || 'Could not pause campaign.');
    } finally {
      setPausingId('');
    }
  };

  const beginLiveEdit = (campaign) => {
    const date = new Date(campaign.end_time);
    setEditingPublishedId(campaign.id);
    setLiveEditForm({
      daily_budget: String(campaign.budget_amount || ''),
      end_time: Number.isNaN(date.getTime()) ? '' : toLocalDateTimeInput(date),
      age_min: String(campaign.targeting?.age_min || 21),
      age_max: String(campaign.targeting?.age_max || 55),
      genders: campaign.targeting?.genders || 'all',
      status: campaign.status === 'paused' ? 'paused' : 'active',
    });
    setError('');
  };

  const saveLiveEdit = async (event, campaign) => {
    event.preventDefault();
    if (!liveEditForm || editingPublishedId !== campaign.id) return;
    setPausingId(campaign.id);
    setError('');
    try {
      const data = await api(`/api/automations/meta-ads/${encodeURIComponent(campaign.id)}`, token, {
        method: 'PATCH',
        body: {
          daily_budget: Number(liveEditForm.daily_budget),
          end_time: new Date(liveEditForm.end_time).toISOString(),
          age_min: Number(liveEditForm.age_min),
          age_max: Number(liveEditForm.age_max),
          genders: liveEditForm.genders,
          status: liveEditForm.status,
        },
      });
      if (!data.campaign) throw new Error('Meta did not return the updated campaign.');
      setCampaigns((current) => current.map((item) => item.id === campaign.id ? data.campaign : item));
      setEditingPublishedId('');
      setLiveEditForm(null);
      setNotice('Published campaign updated in Meta Ads Manager.');
    } catch (saveError) {
      setError(saveError.message || 'Could not update this published campaign.');
    } finally {
      setPausingId('');
    }
  };

  const togglePlacement = (id) => {
    setEditPlacements((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((p) => p !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const removeInterest = (interestId) => {
    setEditInterests((prev) => prev.filter((i) => i.id !== interestId));
  };

  const addInterestBySearch = async () => {
    const q = interestInput.trim();
    if (q.length < 2 || addingInterest) return;
    setAddingInterest(true);
    setError('');
    try {
      const data = await api(`/api/automations/meta-ads/interests?q=${encodeURIComponent(q)}`, token);
      const hit = (data.interests || [])[0];
      if (!hit) {
        setError(`No Meta Ads interest matched "${q}". Try a broader term.`);
      } else {
        setEditInterests((prev) => (prev.some((i) => i.id === hit.id) ? prev : [...prev, hit].slice(0, 10)));
        setInterestInput('');
      }
    } catch (err) {
      setError(err.message || 'Could not search Meta interests.');
    } finally {
      setAddingInterest(false);
    }
  };

  const pageContext = buildMetaAdsPageContext({
    selected_ad_account_id: adAccountId, selected_page_id: pageId, mode: createMode,
    existing_campaign_id: selectedCampaignId, existing_adset_id: selectedAdsetId,
    existing_media_url: mediaSource === 'existing' ? existingVideoUrl : '',
    uploaded_media: mediaSource === 'upload' ? mediaFile : null,
    objective, conversation_platform: conversationPlatform, whatsapp_number: whatsappNumber,
    locations, budget_amount: dailyBudget, start_time: startTime, end_time: endTime, ad_note: adNote,
    pending_campaign_id: reviewCampaign?.id || '',
    review: { primary_text: editPrimaryText, headline: editHeadline, welcome_message: editPrefilled,
      lead_question: editLeadQuestion, age_min: editAgeMin, age_max: editAgeMax, genders: editGender,
      interests: editInterests, placements: editPlacements, launch_status: editLaunchStatus },
  });
  const reviewSetters = { primary_text: setEditPrimaryText, headline: setEditHeadline, welcome_message: setEditPrefilled,
    lead_question: setEditLeadQuestion, age_min: setEditAgeMin, age_max: setEditAgeMax, genders: setEditGender,
    interests: setEditInterests, placements: setEditPlacements, launch_status: setEditLaunchStatus };
  const applyReviewFields = (review) => {
    for (const [key, setter] of Object.entries(reviewSetters)) if (Object.hasOwn(review || {}, key)) setter(review[key]);
  };
  const applyAssistantDraft = (input, summary) => {
    const fields = sanitizeMetaAdsDraft(input);
    setNotice('Setup updated in chat. Open Advanced setup only to change something; otherwise use Prepare review above.');
    if (fields.pending_campaign_id) {
      const selectedDraft = campaigns.find((item) => item.id === fields.pending_campaign_id && ['pending_approval', 'failed'].includes(item.status));
      if (selectedDraft) hydrateReview(selectedDraft);
    }
    if (fields.existing_campaign_id || fields.existing_adset_id) requestedParentRef.current = fields;
    const setters = {
      selected_ad_account_id: selectAdAccount, selected_page_id: setPageId, mode: setCreateMode,
      existing_campaign_id: setSelectedCampaignId, existing_adset_id: setSelectedAdsetId,
      objective: setObjective, conversation_platform: setConversationPlatform, whatsapp_number: setWhatsappNumber,
      locations: setLocations, budget_amount: (value) => setDailyBudget(String(value)), ad_note: setAdNote,
      existing_media_url: (value) => { setExistingVideoUrl(value); if (value) setMediaSource('existing'); },
      start_time: (value) => setSchedule((s) => ({ ...s, start: localTime(value) })),
      end_time: (value) => setSchedule((s) => ({ ...s, end: localTime(value) })),
    };
    for (const [key, setter] of Object.entries(setters)) if (Object.hasOwn(fields, key)) setter(fields[key]);
    applyReviewFields(fields.review);
    if (summary) setNotice(`${summary} Review setup before preparing. No ad has been launched.`);
  };
  const latestReviewRef = useRef(null);
  const latestReviewFieldsRef = useRef(null);
  const latestReviewAccountRef = useRef('');
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  latestReviewRef.current = reviewCampaign;
  // Keep raw display values too: an intentionally blank age input must survive a refresh.
  latestReviewFieldsRef.current = { primary_text: editPrimaryText, headline: editHeadline, welcome_message: editPrefilled,
    lead_question: editLeadQuestion, age_min: editAgeMin, age_max: editAgeMax, genders: editGender,
    interests: editInterests, placements: editPlacements, launch_status: editLaunchStatus };
  latestReviewAccountRef.current = editAdAccountId;
  const refreshAssistantResult = async (result) => {
    const id = result?.campaign_id || result?.result?.campaign?.id || result?.result?.campaign_id;
    if (!id || result?.result?.ok === false) return;
    // Refresh the exact row, not whichever pending campaign happens to be first.
    try {
      const data = await api(`/api/automations/meta-ads/drafts/${encodeURIComponent(id)}`, token);
      if (!mountedRef.current) return;
      const campaign = data.campaign;
      if (!campaign || campaign.id !== id) return;
      setCampaigns((current) => current.some((item) => item.id === id)
        ? current.map((item) => item.id === id ? campaign : item)
        : [campaign, ...current]);
      if (!latestReviewRef.current || latestReviewRef.current.id === id) {
        if (['pending_approval', 'failed'].includes(campaign.status)) {
          const old = latestReviewRef.current;
          const accountEdit = latestReviewAccountRef.current;
          const review = old?.id === id ? preserveReviewEdits(latestReviewFieldsRef.current, campaignReview(old), campaignReview(campaign)) : null;
          hydrateReview(campaign);
          if (old?.id === id && accountEdit !== old.ad_account_id) setEditAdAccountId(accountEdit);
          if (review) applyReviewFields(review);
        }
        else if (latestReviewRef.current?.id === id) setReviewCampaign(null);
      }
    } catch (refreshError) { if (mountedRef.current) setError(refreshError.message || 'Could not refresh the updated ad.'); }
  };
  useEffect(() => {
    if (loading || restoredSetupRef.current) return;
    restoredSetupRef.current = true;
    try {
      const saved = setupKey ? JSON.parse(localStorage.getItem(setupKey) || 'null') : null;
      if (saved?.meta_ads) {
        const matchingDraft = campaigns.some((item) => item.id === saved.meta_ads.pending_campaign_id && ['pending_approval', 'failed'].includes(item.status));
        applyAssistantDraft({ ...saved.meta_ads, review: matchingDraft ? saved.meta_ads.review : undefined });
        const uploadName = saved.upload_reselection || saved.meta_ads.uploaded_media?.name;
        if (typeof uploadName === 'string') setReselectUpload(uploadName);
      }
    } catch {}
    // Restore once after server facts load; subsequent edits remain local.
  }, [loading, setupKey]);
  const serializedSetup = JSON.stringify({ ...pageContext, upload_reselection: mediaFile?.name || reselectUpload });
  const saveReadyRef = useRef(false);
  useEffect(() => {
    if (!setupKey || loading || !restoredSetupRef.current) return;
    if (!saveReadyRef.current) { saveReadyRef.current = true; return; }
    try { localStorage.setItem(setupKey, serializedSetup); } catch {}
  }, [serializedSetup, setupKey, loading]);

  if (loading && !restoredSetupRef.current) {
    return (
      <div className="ma-root" role="status" aria-label="Loading Meta Ads">
        <section className="ma-card" aria-hidden="true">
          <div className="dp-skeleton" style={{ height: 22, width: '45%', maxWidth: 320 }} />
          <div className="dp-skeleton" style={{ height: 72 }} />
          <div className="dp-skeleton" style={{ height: 44, width: '60%' }} />
        </section>
        <section className="ma-card" aria-hidden="true">
          <div className="dp-skeleton" style={{ height: 18, width: '35%', maxWidth: 220 }} />
          <div className="dp-skeleton" style={{ height: 44 }} />
          <div className="dp-skeleton" style={{ height: 44, width: '70%' }} />
        </section>
        <section className="ma-card" aria-hidden="true">
          <div className="dp-skeleton" style={{ height: 18, width: '40%', maxWidth: 260 }} />
          <div className="dp-skeleton" style={{ height: 120 }} />
        </section>
      </div>
    );
  }

  return (
    <div className="ma-root">
      {error ? <div className="auto-banner is-error">{error}</div> : null}
      {notice ? <div className="auto-banner is-success">{notice}</div> : null}
      <AssistantDock session={session} currentView="meta-ads" presentation="inline"
        pageContext={pageContext} onNavigate={onNavigate} onMetaAdsDraft={applyAssistantDraft}
        onMediaAttach={(file) => { setMediaSource('upload'); handleFilePick(file); }}
        onActionComplete={refreshAssistantResult} />
      <section className="ma-card ma-prompt-assets" aria-label="Ad creative">
        <div className="ma-media-head">
          <strong>Creative for your ad</strong>
            {partnershipStatus && !partnershipStatus.ready ? <div className="ma-existing-box">
            <b>Collaboration-ad access needed</b>
            <ul>{partnershipStatus.requirements.map((item) => <li key={item}>{item}</li>)}</ul>
            <small>{partnershipStatus.action}</small>
          </div> : null}
        <div className="ma-conn-actions">
            <button type="button" className="ma-btn-ghost" onClick={() => { setMediaSource('upload'); document.getElementById('ma-prompt-upload')?.click(); }}><Upload size={14} /> Upload image / video</button>
            <button type="button" className="ma-btn-ghost" onClick={() => { setMediaSource('existing'); setAdvancedOpen(true); }}><Link2 size={14} /> Use post / Reel link</button>
          </div>
        </div>
        <input id="ma-prompt-upload" type="file" accept="image/*,video/*" hidden onChange={(e) => { handleFilePick(e.target.files?.[0]); setReselectUpload(''); }} />
        {mediaSource === 'existing' ? <div className="ma-field"><label htmlFor="ma-prompt-link">Existing Instagram / Facebook creative link</label><input id="ma-prompt-link" type="url" value={existingVideoUrl} onChange={(e) => setExistingVideoUrl(e.target.value)} /><label htmlFor="ma-prompt-code">Creator partnership ad code (only for collaboration Reels)</label><input id="ma-prompt-code" value={partnershipAdCode} onChange={(e) => setPartnershipAdCode(e.target.value)} placeholder="Optional — ask the Reel creator for this code" /></div> : null}
        <p className="ma-muted-note">{mediaSource === 'existing' ? 'Linking an existing Reel/post.' : mediaFile ? mediaFile.name + ' selected' : reselectUpload ? 'Reselect ' + reselectUpload : 'Attach in chat or upload here.'}</p>
        <div className="ma-media-head"><span className="ma-muted-note">{selectedAdAccount?.name || 'Choose an ad account in Advanced setup'} · {selectedPage?.name || 'Choose a Page'} · {pageContext.meta_ads.timezone}</span>
          <button type="button" className="ma-btn-primary" disabled={!connected || preparing} onClick={handlePrepare}>{preparing ? prepareStage || 'Preparing…' : 'Prepare review'}</button>
        </div>
      </section>

      {/* Top Connection Bar */}
      <section className="ma-card ma-conn-bar">
        <div className="ma-conn-left">
          <span className={`ma-dot ${connected ? 'is-live' : ''}`} />
          <div>
            <div className="ma-conn-title">
              {connected
                ? `Meta Ads Connected${connections[0]?.account_name ? ` · ${connections[0].account_name}` : ''}`
                : 'Connect Meta Ads Manager'}
            </div>
            <div className="ma-conn-sub">
              {connected
                ? `${adAccounts.length} Ad Account${adAccounts.length === 1 ? '' : 's'} · ${pages.length} Page${pages.length === 1 ? '' : 's'} · Engagement (Max Conversations)`
                : 'Grant ads_management & ads_read to analyze Ad Library and launch Engagement campaigns.'}
            </div>
          </div>
        </div>
          {partnershipStatus && !partnershipStatus.ready ? <div className="ma-existing-box">
            <b>Collaboration-ad access needed</b>
            <ul>{partnershipStatus.requirements.map((item) => <li key={item}>{item}</li>)}</ul>
            <small>{partnershipStatus.action}</small>
          </div> : null}
        <div className="ma-conn-actions">
          {connected ? <button type="button" className="ma-btn-ghost" onClick={checkPartnershipAccess}>Check collaboration ads</button> : null}
          {connected ? <button type="button" className="ma-btn-ghost" onClick={() => connectMetaAds(true)}>
            Enable collaboration ads
          </button> : null}
          {connected ? (
            <button type="button" className="ma-btn-ghost" onClick={loadStatus}>
              <RefreshCw size={14} />
              Refresh
            </button>
          ) : null}
          <button type="button" className="ma-btn-primary" onClick={connectMetaAds}>
            <Megaphone size={15} />
            {connected ? 'Reconnect Meta Ads' : 'Connect Meta Ads'}
          </button>
        </div>
      </section>

      {!connected ? null : (
        <>
          {/* Approval Gate Card (Always shown prominently when a draft is pending approval) */}
          {reviewCampaign ? (
            <section className="ma-card ma-approval-card">
              <div className="ma-approval-head">
                <div className="ma-approval-badge">
                  <ShieldCheck size={16} />
                  <span>
                    {isNewAdsetReview
                      ? 'Approval Required — Create New AdSet in Existing Campaign'
                      : reviewCampaign.parent_campaign_row_id || reviewCampaign.media_analysis?.use_existing_adset
                        ? 'Approval Required — Adding New Ad Inside Existing AdSet'
                        : 'Approval Required Before Publishing'}
                  </span>
                </div>
                <span className="ma-goal-pill">
                  {objectiveLabel(reviewCampaign.objective)} · {destLabel(reviewCampaign.conversation_platform, reviewCampaign.objective)} · {isNewAdsetReview && reviewCampaign.media_analysis?.campaign_budget_managed
                    ? `Parent campaign ${reviewCampaign.budget_type === 'lifetime' ? 'lifetime' : 'daily'} budget · ${reviewCampaign.currency} ${reviewCampaign.budget_amount}`
                    : `${reviewCampaign.currency} ${reviewCampaign.budget_amount}/${reviewCampaign.budget_type === 'lifetime' ? 'lifetime' : 'day'}`}
                </span>
              </div>

              {isNewAdsetReview ? (
                <div className="ma-existing-box">
                  This creates a separate AdSet under <b>{reviewCampaign.media_analysis.parent_campaign_name || reviewCampaign.meta_campaign_id}</b>, using Page <b>{reviewCampaign.page_name || reviewCampaign.page_id}</b>. The existing campaign and its other AdSets will not be edited.
                  {reviewCampaign.media_analysis.parent_campaign_status !== 'ACTIVE' ? ' The parent campaign is not currently active; this does not change its status.' : ''}
                </div>
              ) : null}
              {reviewCampaign.media_analysis?.existing_post?.partnership_ad ? (
                <div className="ma-existing-box">
                  Partnership ad: creator <b>{reviewCampaign.media_analysis.existing_post.creator_username || reviewCampaign.media_analysis.existing_post.creator_instagram_id}</b> with sponsoring Page <b>{reviewCampaign.page_name || reviewCampaign.page_id}</b>. Both identities will be displayed. Meta permission will be checked again before publishing.
                </div>
              ) : null}

              {adAccounts.length > 0 && !reviewCampaign.parent_campaign_row_id && !reviewCampaign.media_analysis?.use_existing_adset && !isNewAdsetReview ? (
                <div className="ma-field">
                  <label>Publish to selected Ad Account · Driftpost will not switch accounts automatically</label>
                  <select value={editAdAccountId} onChange={(e) => setEditAdAccountId(e.target.value)}>
                    {adAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        [{acc.scope === 'portfolio' ? `Portfolio: ${acc.business_name || 'Business'}` : 'Profile'}] {acc.name} · {acc.currency} · {acc.funding_label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="ma-approval-grid">
                {/* Unified Audience Block: Location + Age + Gender in ONE section */}
                <div className="ma-subcard">
                  <div className="ma-subcard-title">
                    <Target size={15} />
                    <span>Audience (Location · Age · Gender)</span>
                  </div>
                  <div className="ma-audience-row">
                    <div className="ma-field">
                      <label>Audience locations · {reviewCampaign.location_resolved?.locations?.length || 1}</label>
                      <div className="ma-readonly-chip">
                        <MapPin size={13} />
                        <span>{reviewCampaign.location_resolved?.display_name || reviewCampaign.location_query}</span>
                      </div>
                      {Array.isArray(reviewCampaign.location_resolved?.locations) ? (
                        <div className="ma-review-locations">
                          {reviewCampaign.location_resolved.locations.map((item, index) => (
                            <span key={`${item.lat}-${item.lng}`}>
                              <b>{index + 1}</b>{item.label} · {item.radius_km} km radius
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div className="ma-field">
                      <label>Age</label>
                      <div className="ma-age-pair">
                        <input
                          type="number"
                          min={18}
                          max={60}
                          value={editAgeMin}
                          onChange={(e) => setEditAgeMin(e.target.value === '' ? '' : String(Math.max(18, Math.min(65, Number(e.target.value) || 18))))}
                          aria-label="Minimum age"
                        />
                        <span>to</span>
                        <input
                          type="number"
                          min={18}
                          max={65}
                          value={editAgeMax}
                          onChange={(e) => setEditAgeMax(e.target.value === '' ? '' : String(Math.max(18, Math.min(65, Number(e.target.value) || 55))))}
                          aria-label="Maximum age"
                        />
                      </div>
                    </div>
                    <div className="ma-field">
                      <label>Gender</label>
                      <select value={editGender} onChange={(e) => setEditGender(e.target.value)}>
                        <option value="all">All</option>
                        <option value="female">Women</option>
                        <option value="male">Men</option>
                      </select>
                    </div>
                  </div>

                  {/* Detailed Targeting (Verified Meta Interests) */}
                  <div className="ma-field ma-mt">
                    <label>Detailed Targeting (AI + Meta Interests)</label>
                    {editInterests.length ? (
                      <div className="ma-chips">
                        {editInterests.map((item) => (
                          <span key={item.id} className="ma-chip">
                            {item.name}
                            <button
                              type="button"
                              className="ma-chip-x"
                              onClick={() => removeInterest(item.id)}
                              aria-label={`Remove ${item.name}`}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="ma-muted-note">Broad Advantage+ engagement audience in target location.</div>
                    )}
                    <div className="ma-interest-add">
                      <input
                        type="text"
                        placeholder="Add Meta interest (e.g. Jewelry, Fitness)…"
                        value={interestInput}
                        onChange={(e) => setInterestInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void addInterestBySearch();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="ma-btn-ghost"
                        disabled={addingInterest || interestInput.trim().length < 2}
                        onClick={addInterestBySearch}
                      >
                        {addingInterest ? 'Adding…' : '+ Add'}
                      </button>
                    </div>
                    {reviewCampaign.targeting?.rationale ? (
                      <p className="ma-rationale">{reviewCampaign.targeting.rationale}</p>
                    ) : null}
                  </div>

                  {/* Placements */}
                  <div className="ma-field ma-mt">
                    <label>Ad Placements ({destLabel(reviewCampaign.conversation_platform, reviewCampaign.objective)})</label>
                    <div className="ma-chips">
                      {PLACEMENT_OPTIONS.map((opt) => {
                        const disabled = reviewCampaign.conversation_platform === 'instagram' && opt.id === 'facebook';
                        const active = !disabled && editPlacements.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={disabled}
                            className={`ma-toggle-chip ${active ? 'is-on' : ''}`}
                            onClick={() => togglePlacement(opt.id)}
                          >
                            <Layers size={12} />
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Ad Copy + Pre-filled Message */}
                <div className="ma-subcard">
                  <div className="ma-subcard-title">
                    <Sparkles size={15} />
                    <span>AI Ad Copy & Pre-filled Message</span>
                  </div>

                  {reviewCampaign.media_analysis?.product_or_service ? (
                    <div className="ma-muted-note" style={{ marginBottom: 10 }}>
                      <strong>AI Detected:</strong> {reviewCampaign.media_analysis.product_or_service}
                      {reviewCampaign.media_analysis.on_screen_text ? ` · On-screen: "${String(reviewCampaign.media_analysis.on_screen_text).slice(0, 70)}"` : ''}
                      {reviewCampaign.media_analysis.transcript ? ' · Audio transcribed' : ''}
                    </div>
                  ) : null}

                  <div className="ma-interest-add" style={{ marginBottom: 12 }}>
                    <input
                      type="text"
                      placeholder="Optional AI tweak (e.g. Hinglish, shorter hook, focus on wholesale)…"
                      value={regenInstruction}
                      onChange={(e) => setRegenInstruction(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleRegenerateAi();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="ma-btn-ghost"
                      disabled={regenerating}
                      onClick={handleRegenerateAi}
                    >
                      {regenerating ? <Loader2 size={13} className="ma-spin" /> : <RefreshCw size={13} />}
                      <span>{regenerating ? 'Rewriting…' : 'Regenerate AI'}</span>
                    </button>
                  </div>

                  <div className="ma-field">
                    <label>Primary Text</label>
                    <textarea
                      rows={4}
                      value={editPrimaryText}
                      onChange={(e) => setEditPrimaryText(e.target.value)}
                    />
                  </div>

                  <div className="ma-field ma-mt">
                    <label>Headline</label>
                    <input
                      type="text"
                      value={editHeadline}
                      onChange={(e) => setEditHeadline(e.target.value)}
                    />
                  </div>

                  {reviewCampaign.objective !== 'OUTCOME_AWARENESS' ? (
                    <div className="ma-field ma-mt">
                      <label>
                        {reviewCampaign.conversation_platform === 'lead_form'
                          ? 'Instant Lead Form Intro'
                          : `Default Pre-filled Message (${reviewCampaign.conversation_platform === 'whatsapp' ? 'WhatsApp' : 'Instagram DM'})`}
                      </label>
                      <input
                        type="text"
                        value={editPrefilled}
                        onChange={(e) => setEditPrefilled(e.target.value)}
                      />
                    </div>
                  ) : null}

                  {reviewCampaign.objective === 'OUTCOME_LEADS' && reviewCampaign.conversation_platform === 'lead_form' ? (
                    <div className="ma-field ma-mt">
                      <label>Instant Lead Form Custom Question (Name, Phone & Email auto-included)</label>
                      <input
                        type="text"
                        value={editLeadQuestion}
                        onChange={(e) => setEditLeadQuestion(e.target.value)}
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Meta Ad Library Research Summary */}
              {reviewCampaign.ad_library_insights ? (
                <div className="ma-library-box">
                  <div className="ma-library-head">
                    <span>Meta Ad Library Research</span>
                    <span className={`ma-status-tag ${reviewCampaign.ad_library_insights.status === 'live' ? 'is-ok' : ''}`}>
                      {reviewCampaign.ad_library_insights.status === 'live'
                        ? `${reviewCampaign.ad_library_insights.ads?.length || 0} live ads analyzed`
                        : 'Creative-grounded mode'}
                    </span>
                  </div>
                  <p className="ma-muted-note">{reviewCampaign.ad_library_insights.note}</p>
                  {Array.isArray(reviewCampaign.ad_library_insights.ads) && reviewCampaign.ad_library_insights.ads.length > 0 ? (
                    <div className="ma-library-refs">
                      {reviewCampaign.ad_library_insights.ads.slice(0, 3).map((ref) => (
                        <div key={ref.id} className="ma-library-ref">
                          <strong>{ref.page_name}</strong>
                          <span>{ref.headline || ref.body}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Approval Action Bar */}
              <div className="ma-approval-footer">
                <div className="ma-launch-mode">
                  <button
                    type="button"
                    className={`ma-mode-btn ${editLaunchStatus === 'ACTIVE' ? 'is-active' : ''}`}
                    onClick={() => setEditLaunchStatus('ACTIVE')}
                  >
                    Launch Active
                  </button>
                  <button
                    type="button"
                    className={`ma-mode-btn ${editLaunchStatus === 'PAUSED' ? 'is-active' : ''}`}
                    onClick={() => setEditLaunchStatus('PAUSED')}
                  >
                    Publish Paused
                  </button>
                </div>
                <div className="ma-approval-btns">
                  <button
                    type="button"
                    className="ma-btn-ghost"
                    disabled={Boolean(publishingId)}
                    onClick={() => handleRejectDraft(reviewCampaign.id)}
                  >
                    <Trash2 size={14} />
                    Discard
                  </button>
                  <button
                    type="button"
                    className="ma-btn-approve"
                    disabled={Boolean(publishingId)}
                    onClick={handleApproveAndPublish}
                  >
                    {publishingId ? <Loader2 size={15} className="ma-spin" /> : <CheckCircle2 size={15} />}
                    {publishingId ? 'Publishing to Meta…' : 'Approve & Publish Ad'}
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          {/* Minimal Manual Creation Form */}
          <button type="button" className="ma-btn-ghost ma-advanced-toggle" aria-expanded={advancedOpen} aria-controls="ma-advanced-setup" onClick={() => setAdvancedOpen((value) => !value)}>
            <Pencil size={14} /> Advanced setup {advancedOpen ? '−' : '+'}
          </button>
          {advancedOpen ? <div id="ma-advanced-setup">
          <form className="ma-card ma-form-card" onSubmit={handlePrepare}>
            <div className="ma-form-top">
              <div>
                <h2 className="ma-section-title">
                  {targetParentAdset
                    ? `Add New Ad to Existing AdSet (${targetParentAdset.headline || targetParentAdset.meta_adset_id})`
                    : createMode === 'existing_adset'
                      ? 'Create New Ad in Existing AdSet'
                      : createMode === 'new_adset'
                        ? `New AdSet in Existing Campaign`
                        : `New ${objectiveLabel(objective)} Ad`}
                </h2>
                <p className="ma-section-sub">
                  {targetParentAdset || createMode === 'existing_adset'
                    ? 'Select 1 existing Meta AdSet and only change the media — budget, audience & schedule stay untouched.'
                    : createMode === 'new_adset'
                      ? 'Creates a separate AdSet under the selected campaign. Choose the Page identity, audience, budget, and schedule; it will be reviewed before publishing.'
                      : 'Choose a goal, add media, and place one or more radius pins on the map. AI handles copy and the remaining setup.'}
                </p>
              </div>
              {targetParentAdset ? (
                <button
                  type="button"
                  className="ma-btn-ghost"
                  onClick={() => setTargetParentAdset(null)}
                >
                  <X size={14} />
                  Cancel AdSet Mode
                </button>
              ) : (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <div className="ma-launch-mode" role="tablist" aria-label="Creation Mode">
                    <button
                      type="button"
                      className={`ma-mode-btn ${createMode === 'new' ? 'is-active' : ''}`}
                      onClick={() => setCreateMode('new')}
                    >
                      New Campaign
                    </button>
                    <button
                      type="button"
                      className={`ma-mode-btn ${createMode === 'existing_campaign' ? 'is-active' : ''}`}
                      onClick={() => setCreateMode('existing_campaign')}
                    >
                      Use Existing Campaign
                    </button>
                    <button
                      type="button"
                      className={`ma-mode-btn ${createMode === 'existing_adset' ? 'is-active' : ''}`}
                      onClick={() => setCreateMode('existing_adset')}
                    >
                      Use Existing AdSet
                    </button>
                    <button
                      type="button"
                      className={`ma-mode-btn ${createMode === 'new_adset' ? 'is-active' : ''}`}
                      onClick={() => setCreateMode('new_adset')}
                    >
                      New AdSet in Campaign
                    </button>
                  </div>
                  {createMode === 'new' ? (
                    <div className="ma-launch-mode" role="tablist" aria-label="Campaign Goal">
                      {OBJECTIVE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={objective === opt.id}
                          className={`ma-mode-btn ${objective === opt.id ? 'is-active' : ''}`}
                          onClick={() => {
                            setObjective(opt.id);
                            if (opt.id === 'OUTCOME_LEADS' && !['lead_form', 'whatsapp', 'instagram'].includes(conversationPlatform)) {
                              setConversationPlatform('lead_form');
                            } else if (opt.id === 'OUTCOME_ENGAGEMENT' && !['whatsapp', 'instagram'].includes(conversationPlatform)) {
                              setConversationPlatform('whatsapp');
                            }
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {!targetParentAdset ? (
              <div className="ma-grid-2">
                <div className="ma-field">
                  <label>Ad Account</label>
                  <select value={adAccountId} onChange={(e) => selectAdAccount(e.target.value)} required>
                    {adAccounts.length === 0 ? <option value="">No Ad Accounts found</option> : null}
                    {adAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        [{acc.scope === 'portfolio' ? `Portfolio: ${acc.business_name || 'Business'}` : 'Profile'}] {acc.name} · {acc.currency} · {acc.funding_label}
                      </option>
                    ))}
                  </select>
                </div>
                {createMode === 'existing_campaign' || createMode === 'new_adset' ? (
                  <>
                    <div className="ma-field">
                      <label>Select Existing Campaign {loadingAdsets ? '(Loading…)' : ''}</label>
                      <select
                        value={selectedCampaignId}
                        onChange={(e) => {
                          const nextCampaignId = e.target.value;
                          setSelectedCampaignId(nextCampaignId);
                          setSelectedAdsetId('');
                          if (createMode === 'new_adset') {
                            const campaign = existingCampaigns.find((item) => item.id === nextCampaignId);
                            if (OBJECTIVE_OPTIONS.some((item) => item.id === campaign?.objective)) setObjective(campaign.objective);
                            const destination = existingAdsets.find((item) => item.campaign_id === nextCampaignId)?.destination_type;
                            if (destination === 'WHATSAPP') setConversationPlatform('whatsapp');
                            else if (destination === 'INSTAGRAM_DIRECT') setConversationPlatform('instagram');
                            else if (destination === 'ON_AD') setConversationPlatform('lead_form');
                          } else {
                            setPageId('');
                          }
                        }}
                        disabled={loadingAdsets || existingCampaigns.length === 0}
                        required
                      >
                        <option value="">{existingCampaigns.length ? 'Choose a campaign…' : loadingAdsets ? 'Loading campaigns…' : 'No campaigns found on this account'}</option>
                        {existingCampaigns.map((campaign) => (
                          <option key={campaign.id} value={campaign.id}>
                            {campaign.name}{campaign.status ? ` · ${campaign.status}` : ''} · {objectiveLabel(campaign.objective)}
                          </option>
                        ))}
                      </select>
                      <small>{existingCampaigns.length} existing campaign{existingCampaigns.length === 1 ? '' : 's'} loaded from this ad account.</small>
                    </div>
                    {createMode === 'existing_campaign' ? <div className="ma-field">
                      <label>Select AdSet in Campaign</label>
                      <select
                        value={selectedAdsetId}
                        onChange={(e) => {
                          const nextAdset = existingAdsets.find((adset) => adset.id === e.target.value);
                          setSelectedAdsetId(e.target.value);
                          setPageId(nextAdset?.page_id || '');
                        }}
                        disabled={loadingAdsets || campaignAdsets.length === 0}
                        required
                      >
                        <option value="">Choose an AdSet…</option>
                        {campaignAdsets.length === 0 ? (
                          <option value="" disabled>{loadingAdsets ? 'Loading AdSets…' : 'No available AdSets in this campaign'}</option>
                        ) : null}
                        {campaignAdsets.map((adset) => (
                          <option key={adset.id} value={adset.id}>
                            {adset.name} · {adset.status}
                          </option>
                        ))}
                      </select>
                      <small>{campaignAdsets.length} AdSet{campaignAdsets.length === 1 ? '' : 's'} in the selected campaign.</small>
                    </div> : null}
                  </>
                ) : createMode === 'existing_adset' ? (
                  <div className="ma-field">
                    <label>Select Existing AdSet {loadingAdsets ? '(Loading…)' : ''}</label>
                    <select
                      value={selectedAdsetId}
                      onChange={(e) => {
                        const nextAdset = existingAdsets.find((adset) => adset.id === e.target.value);
                        setSelectedAdsetId(e.target.value);
                        setSelectedCampaignId(nextAdset?.campaign_id || '');
                        setPageId(nextAdset?.page_id || '');
                      }}
                      disabled={loadingAdsets || existingAdsets.length === 0}
                      required
                    >
                      {existingAdsets.length === 0 ? (
                        <option value="">{loadingAdsets ? 'Loading all AdSets…' : 'No available AdSets on this account'}</option>
                      ) : null}
                      {existingAdsets.map((adset) => (
                        <option key={adset.id} value={adset.id}>
                          {adset.campaign_name || `Campaign ${adset.campaign_id || 'unknown'}`} / {adset.name} · {adset.status}
                        </option>
                      ))}
                    </select>
                    <small>{existingAdsets.length} AdSet{existingAdsets.length === 1 ? '' : 's'} loaded from this ad account.</small>
                  </div>
                ) : (
                  <div className="ma-field">
                    <label>Facebook Page / IG Identity</label>
                    <select value={pageId} onChange={(e) => setPageId(e.target.value)} required>
                      {pages.length === 0 ? <option value="">No Pages found</option> : null}
                      {pages.map((pg) => (
                        <option key={pg.id} value={pg.id}>
                          {pg.name}{pg.instagram_username ? ` · ${pg.instagram_username}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {createMode !== 'new' ? (
                  <div className="ma-field">
                    <label>Facebook Page / IG Identity</label>
                    {createMode !== 'new_adset' && selectedExistingAdset?.page_id ? (
                      <div className="ma-existing-box">
                        {selectedPage?.id === selectedExistingAdset.page_id
                          ? `${selectedPage.name} · ${selectedExistingAdset.page_id}`
                          : `Page ID ${selectedExistingAdset.page_id} (from the selected AdSet)`}
                      </div>
                    ) : (
                      <select value={pageId} onChange={(e) => setPageId(e.target.value)} required>
                        <option value="">Select the Page for this AdSet</option>
                        {pages.map((page) => (
                          <option key={page.id} value={page.id}>
                            {page.name}{page.instagram_username ? ` · ${page.instagram_username}` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Media Source: Upload OR Existing Video/Reel Link (Zero Download) */}
            <div className="ma-field">
              <div className="ma-media-head">
                <label>Creative Source</label>
                <div className="ma-launch-mode">
                  <button
                    type="button"
                    className={`ma-mode-btn ${mediaSource === 'upload' ? 'is-active' : ''}`}
                    onClick={() => setMediaSource('upload')}
                  >
                    Upload Media
                  </button>
                  <button
                    type="button"
                    className={`ma-mode-btn ${mediaSource === 'existing' ? 'is-active' : ''}`}
                    onClick={() => setMediaSource('existing')}
                  >
                    Existing Video / Reel Link
                  </button>
                </div>
              </div>

              {mediaSource === 'existing' ? (
                <div className="ma-existing-box">
                  <div className="ma-existing-row">
                    <input
                      type="url"
                      placeholder="Paste Instagram Reel/Post or Facebook Reel/Video link (runs directly on Meta, no download)"
                      value={existingVideoUrl}
                      onChange={(e) => setExistingVideoUrl(e.target.value)}
                    />
                    <button
                      type="button"
                      className="ma-btn-ghost"
                      disabled={loadingPosts || !pageId}
                      onClick={loadRecentPosts}
                    >
                      <Link2 size={14} />
                      {loadingPosts ? 'Loading…' : 'Pick Recent'}
                    </button>
                  </div>
                  {recentPosts.length > 0 ? (
                    <div className="ma-recent-grid">
                      {recentPosts.slice(0, 8).map((post) => {
                        const selected = existingVideoUrl.trim() === post.permalink;
                        return (
                          <button
                            key={`${post.kind}-${post.id}`}
                            type="button"
                            className={`ma-recent-item ${selected ? 'is-selected' : ''}`}
                            onClick={() => setExistingVideoUrl(post.permalink || post.id)}
                          >
                            {post.thumbnail_url ? (
                              <img src={post.thumbnail_url} alt="" className="ma-recent-thumb" />
                            ) : (
                              <div className="ma-recent-thumb ma-recent-placeholder">{post.platform}</div>
                            )}
                            <span className="ma-recent-cap">
                              {post.caption || `${post.platform === 'instagram' ? 'IG' : 'FB'} ${post.media_type}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div
                  className={`ma-dropzone ${mediaFile ? 'has-file' : ''}`}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFilePick(e.dataTransfer?.files?.[0]);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                  }}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*"
                    hidden
                    onChange={(e) => handleFilePick(e.target.files?.[0])}
                  />
                  {mediaFile ? (
                    <div className="ma-media-preview">
                      {mediaFile.type.startsWith('video/') ? (
                        <video src={mediaPreviewUrl} muted playsInline className="ma-thumb" />
                      ) : (
                        <img src={mediaPreviewUrl} alt="Ad creative preview" className="ma-thumb" />
                      )}
                      <div className="ma-media-meta">
                        <strong>{mediaFile.name}</strong>
                        <span>{(mediaFile.size / (1024 * 1024)).toFixed(2)} MB · Click to replace</span>
                      </div>
                    </div>
                  ) : (
                    <div className="ma-drop-empty">
                      <Upload size={18} />
                      <span>Click to upload image, video, or IG/FB Reel</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {!targetParentAdset && ['new', 'new_adset'].includes(createMode) && objective !== 'OUTCOME_AWARENESS' ? (
              <div className="ma-grid-2">
                <div className="ma-field">
                  <label>{objective === 'OUTCOME_LEADS' ? 'Lead Capture Method' : 'Message Destination (Required)'}</label>
                  <div className="ma-dest-row">
                    {objective === 'OUTCOME_LEADS' ? (
                      <button
                        type="button"
                        className={`ma-dest-btn ${conversationPlatform === 'lead_form' ? 'is-active' : ''}`}
                        onClick={() => setConversationPlatform('lead_form')}
                      >
                        <Target size={15} />
                        <span>Instant Form</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`ma-dest-btn ${conversationPlatform === 'whatsapp' ? 'is-active' : ''}`}
                      onClick={() => setConversationPlatform('whatsapp')}
                    >
                      <MessageCircle size={15} />
                      <span>WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      className={`ma-dest-btn ${conversationPlatform === 'instagram' ? 'is-active' : ''}`}
                      onClick={() => setConversationPlatform('instagram')}
                    >
                      <Instagram size={15} />
                      <span>Instagram DM</span>
                    </button>
                  </div>
                </div>

                {conversationPlatform === 'whatsapp' ? (
                  <div className="ma-field">
                    <label>WhatsApp Business Number (Optional)</label>
                    <input
                      type="text"
                      placeholder="+91 9876543210 (uses Page default if blank)"
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                    />
                  </div>
                ) : conversationPlatform === 'lead_form' ? (
                  <div className="ma-field">
                    <label>Native Meta Lead Form</label>
                    <div className="ma-readonly-chip">
                      <Sparkles size={14} />
                      <span>AI auto-builds Form (Name, Phone, Email + custom question)</span>
                    </div>
                  </div>
                ) : (
                  <div className="ma-field">
                    <label>Linked Instagram Account</label>
                    <div className="ma-readonly-chip">
                      <Instagram size={14} />
                      <span>{selectedPage?.instagram_username || 'No Instagram linked to selected Page'}</span>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {!targetParentAdset && ['new', 'new_adset'].includes(createMode) ? (
              <>
                {/* Multi-location map + per-pin radius */}
                <div className="ma-field">
                  <MetaAdsLocationMap
                    locations={locations}
                    onChange={setLocations}
                    selectedId={selectedLocationId}
                    onSelect={setSelectedLocationId}
                  />
                </div>

                {/* Daily budget */}
                <div className="ma-grid-2">
                  <div className="ma-field">
                    <label>{createMode === 'new_adset' && campaignBudgetManaged
                      ? 'Parent Campaign Budget'
                      : `Daily Budget (${selectedAdAccount?.currency || 'INR'}${selectedAdAccount?.min_daily_budget ? ` · min ${Math.ceil(selectedAdAccount.min_daily_budget)}` : ''}) · Ad Set`}</label>
                    {createMode === 'new_adset' && campaignBudgetManaged ? (
                      <div className="ma-existing-box">This campaign manages the budget. The new AdSet will use its campaign-level budget; no separate AdSet budget will be created.</div>
                    ) : <input
                      type="number"
                      min={1}
                      step="any"
                      value={dailyBudget}
                      onChange={(e) => setDailyBudget(e.target.value)}
                      required
                    />}
                  </div>
                </div>

                {/* Start & End Time */}
                <div className="ma-grid-2">
                  <div className="ma-field">
                    <label>Start Date & Time</label>
                    <input
                      type="datetime-local"
                      value={startTime}
                      onChange={(e) => setSchedule((s) => ({ ...s, start: e.target.value }))}
                      required
                    />
                  </div>
                  <div className="ma-field">
                    <label>End Date & Time</label>
                    <input
                      type="datetime-local"
                      value={endTime}
                      onChange={(e) => setSchedule((s) => ({ ...s, end: e.target.value }))}
                      required
                    />
                  </div>
                </div>
              </>
            ) : null}

            {/* Optional short note */}
            <div className="ma-field">
              <label>Optional Offer / Text Context</label>
              <input
                type="text"
                placeholder="Optional: mention a specific offer, price, or service detail for the AI"
                value={adNote}
                onChange={(e) => setAdNote(e.target.value)}
              />
            </div>

            <div className="ma-form-actions">
              <button type="submit" className="ma-btn-primary ma-btn-lg" disabled={preparing}>
                {preparing ? <Loader2 size={16} className="ma-spin" /> : <Sparkles size={16} />}
                {preparing
                  ? prepareStage || 'Analyzing & Preparing…'
                  : targetParentAdset || createMode === 'existing_adset'
                    ? 'Prepare New Ad in Selected AdSet'
                    : createMode === 'new_adset'
                      ? 'Analyze & Prepare New AdSet'
                    : `Analyze Media & Prepare ${objectiveLabel(objective)} Ad`}
              </button>
            </div>
          </form>
          </div> : null}

          {/* Recent Campaigns List */}
          {campaigns.length > 0 ? (
            <section className="ma-card ma-history-card">
              <h3 className="ma-subcard-title">
                <Clock size={15} />
                <span>Meta Ad Campaigns</span>
              </h3>
              <div className="ma-history-list">
                {(showAllCampaigns ? campaigns : campaigns.slice(0, 3)).map((camp) => (
                  <div key={camp.id} className="ma-history-row">
                    <div className="ma-history-info">
                      <div className="ma-history-top">
                        <strong>{camp.headline || camp.media_filename || 'Engagement Ad'}</strong>
                        <span className={`ma-status-tag is-${camp.status}`}>
                          {camp.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="ma-history-meta">
                        <span>{camp.ad_account_name || camp.ad_account_id}</span>
                        <span>·</span>
                        <span>Page: {camp.page_name || camp.page_id}</span>
                        <span>·</span>
                        <span>{objectiveLabel(camp.objective)}</span>
                        <span>·</span>
                        <span>{destLabel(camp.conversation_platform, camp.objective)}</span>
                        <span>·</span>
                        <span>{camp.location_resolved?.display_name || camp.location_query}</span>
                        <span>·</span>
                        <span>{camp.currency} {camp.budget_amount}/day</span>
                        {camp.parent_campaign_row_id ? (
                          <>
                            <span>·</span>
                            <span>Added to AdSet {camp.meta_adset_id}</span>
                          </>
                        ) : null}
                        {camp.meta_campaign_id ? (
                          <>
                            <span>·</span>
                            <a
                              href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(String(camp.ad_account_id || '').replace(/^act_/, ''))}`}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#fafafa', textDecoration: 'underline' }}
                            >
                              Meta ↗ {camp.meta_campaign_id}
                            </a>
                          </>
                        ) : null}
                      </div>
                      {editingPublishedId === camp.id && liveEditForm ? (
                        <form className="ma-live-edit" onSubmit={(event) => saveLiveEdit(event, camp)}>
                          <div className="ma-live-edit-heading">
                            <strong>Edit live campaign</strong>
                            <span>Changes apply to the published Meta campaign.</span>
                          </div>
                          <div className="ma-live-edit-grid">
                            <label>
                              Daily budget · {camp.currency}
                              <input
                                type="number"
                                min={1}
                                max={1000000}
                                step="any"
                                value={liveEditForm.daily_budget}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, daily_budget: event.target.value }))}
                                required
                              />
                            </label>
                            <label>
                              End date & time
                              <input
                                type="datetime-local"
                                value={liveEditForm.end_time}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, end_time: event.target.value }))}
                                required
                              />
                            </label>
                            <label>
                              Minimum age
                              <input
                                type="number"
                                min={18}
                                max={65}
                                value={liveEditForm.age_min}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, age_min: event.target.value }))}
                                required
                              />
                            </label>
                            <label>
                              Maximum age
                              <input
                                type="number"
                                min={18}
                                max={65}
                                value={liveEditForm.age_max}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, age_max: event.target.value }))}
                                required
                              />
                            </label>
                            <label>
                              Gender
                              <select
                                value={liveEditForm.genders}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, genders: event.target.value }))}
                              >
                                <option value="all">All</option>
                                <option value="female">Female</option>
                                <option value="male">Male</option>
                              </select>
                            </label>
                            <label>
                              Delivery status
                              <select
                                value={liveEditForm.status}
                                onChange={(event) => setLiveEditForm((value) => ({ ...value, status: event.target.value }))}
                              >
                                <option value="active">Active</option>
                                <option value="paused">Paused</option>
                              </select>
                            </label>
                          </div>
                          <div className="ma-live-edit-actions">
                            <button type="submit" className="ma-btn-primary" disabled={pausingId === camp.id}>
                              <Save size={13} />
                              {pausingId === camp.id ? 'Saving…' : 'Save to Meta'}
                            </button>
                            <button type="button" className="ma-btn-ghost" onClick={() => { setEditingPublishedId(''); setLiveEditForm(null); }}>
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : null}
                      {camp.error_message ? (
                        <div className="ma-history-err">{camp.error_message}</div>
                      ) : null}
                    </div>
                    <div className="ma-history-actions">
                      {['published', 'paused'].includes(camp.status) && camp.meta_adset_id ? (
                        <button
                          type="button"
                          className="ma-btn-ghost"
                          onClick={() => editingPublishedId === camp.id
                            ? (setEditingPublishedId(''), setLiveEditForm(null))
                            : beginLiveEdit(camp)}
                        >
                          <Pencil size={13} />
                          {editingPublishedId === camp.id ? 'Close editor' : 'Edit live ad'}
                        </button>
                      ) : null}
                      {['published', 'paused'].includes(camp.status) && camp.meta_adset_id ? (
                        <button
                          type="button"
                          className="ma-btn-ghost"
                          onClick={() => {
                            setTargetParentAdset(camp);
                            setAdvancedOpen(true);
                            setPageId(camp.page_id || pageId);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        >
                          <Plus size={14} />
                          Add Ad to AdSet
                        </button>
                      ) : null}
                      {['pending_approval', 'failed'].includes(camp.status) ? (
                        <button
                          type="button"
                          className="ma-btn-ghost"
                          onClick={() => hydrateReview(camp)}
                        >
                          <Play size={13} />
                          Review & Approve
                        </button>
                      ) : null}
                      {camp.status === 'published' && camp.meta_campaign_id ? (
                        <button
                          type="button"
                          className="ma-btn-ghost"
                          disabled={pausingId === camp.id}
                          onClick={() => handlePauseLive(camp.id)}
                        >
                          <PauseCircle size={14} />
                          {pausingId === camp.id ? 'Pausing…' : 'Pause'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
                {campaigns.length > 3 ? <button type="button" className="ma-btn-ghost" onClick={() => setShowAllCampaigns((value) => !value)}>{showAllCampaigns ? 'Show less' : 'Show all ' + campaigns.length + ' campaigns'}</button> : null}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
