import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ExplanationAction,
  ExplanationLevel,
  ExplanationMessage,
  ExplanationRecord,
  HighlightWithExplanations,
  ImageStyle,
  SelectionEvent,
  TextLocator,
  VideoJobRecord,
} from '../../shared/types.ts';
import type { CompanionTab, DrawerSectionStatus } from '../components/ExplanationDrawer.tsx';
import { consumeSseStream } from '../lib/sse.ts';

export interface ActiveCompanionContext {
  highlightId: string | null;
  locator: TextLocator;
  surroundingContext: string;
}

export function findCachedExplanation(
  highlights: HighlightWithExplanations[],
  activeContext: ActiveCompanionContext | null,
  modality: 'text' | 'image',
  variant: string,
): ExplanationRecord | null {
  if (!activeContext) return null;
  const activeHighlight = activeContext.highlightId
    ? highlights.find((h) => h.id === activeContext.highlightId)
    : highlights.find(
        (h) =>
          h.section === activeContext.locator.section &&
          h.exact === activeContext.locator.exact &&
          h.prefix === activeContext.locator.prefix &&
          h.suffix === activeContext.locator.suffix,
      );
  if (!activeHighlight) return null;
  return (
    activeHighlight.explanations.find((e) => e.modality === modality && e.variant === variant) ??
    null
  );
}

const DRAWER_WIDTH_STORAGE_KEY = 'understandme.drawerWidth';

function loadDrawerWidth(): number {
  try {
    const saved = Number(localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= 320 && saved <= 560) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 380;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // ignore parse error
  }
  return `${fallback} (HTTP ${res.status})`;
}

export interface UsePassageCompanionOptions {
  documentId: string;
  initialHighlightId?: string | null;
  onConsumeInitialHighlight?: () => void;
  initialTab?: CompanionTab | null;
  onConsumeInitialTab?: () => void;
  enrichContext?: (selection: SelectionEvent) => Promise<string>;
  onNavigateToHighlightSection?: (section: number) => void;
}

export function usePassageCompanion({
  documentId,
  initialHighlightId,
  onConsumeInitialHighlight,
  initialTab,
  onConsumeInitialTab,
  enrichContext,
  onNavigateToHighlightSection,
}: UsePassageCompanionOptions) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [preferredTab, setPreferredTab] = useState<CompanionTab | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(loadDrawerWidth);
  const [popoverSelection, setPopoverSelection] = useState<SelectionEvent | null>(null);
  const [highlights, setHighlights] = useState<HighlightWithExplanations[]>([]);
  const [activeContext, setActiveContext] = useState<ActiveCompanionContext | null>(null);

  const [level, setLevel] = useState<ExplanationLevel>('standard');
  const [textStatus, setTextStatus] = useState<DrawerSectionStatus>('idle');
  const [textContent, setTextContent] = useState('');
  const [textCached, setTextCached] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  const [style, setStyle] = useState<ImageStyle>('diagram');
  const [imageStatus, setImageStatus] = useState<DrawerSectionStatus>('idle');
  const [imageRecord, setImageRecord] = useState<ExplanationRecord | null>(null);
  const [imageCached, setImageCached] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ExplanationMessage[]>([]);
  const [followupStatus, setFollowupStatus] = useState<DrawerSectionStatus>('idle');
  const [followupDraftText, setFollowupDraftText] = useState('');
  const [followupError, setFollowupError] = useState<string | null>(null);

  const [videoJobs, setVideoJobs] = useState<VideoJobRecord[]>([]);
  const [activeVideoJob, setActiveVideoJob] = useState<VideoJobRecord | null>(null);
  const [videoCached, setVideoCached] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const textAbortRef = useRef<AbortController | null>(null);
  const imageAbortRef = useRef<AbortController | null>(null);
  const followupAbortRef = useRef<AbortController | null>(null);
  const videoPollTimerRef = useRef<number | null>(null);
  const consumedHighlightRef = useRef<string | null>(null);
  const activeContextRef = useRef<ActiveCompanionContext | null>(null);
  activeContextRef.current = activeContext;

  const abortAll = useCallback(() => {
    textAbortRef.current?.abort();
    textAbortRef.current = null;
    imageAbortRef.current?.abort();
    imageAbortRef.current = null;
    followupAbortRef.current?.abort();
    followupAbortRef.current = null;
  }, []);

  const refreshHighlights = useCallback(async () => {
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/highlights`);
      if (!res.ok) return;
      const data = (await res.json()) as { highlights: HighlightWithExplanations[] };
      setHighlights(data.highlights);
    } catch {
      // ignore transient error
    }
  }, [documentId]);

  const refreshVideoJobs = useCallback(async () => {
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/video-jobs`);
      if (!res.ok) return;
      const data = (await res.json()) as { jobs: VideoJobRecord[] };
      setVideoJobs(data.jobs);
    } catch {
      // ignore transient error
    }
  }, [documentId]);

  const upsertVideoJobInList = useCallback((job: VideoJobRecord) => {
    setVideoJobs((prev) => {
      const idx = prev.findIndex((item) => item.id === job.id);
      if (idx === -1) return [job, ...prev];
      const next = [...prev];
      next[idx] = job;
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(drawerWidth));
    } catch {
      // ignore storage errors
    }
  }, [drawerWidth]);

  useEffect(() => {
    abortAll();
    consumedHighlightRef.current = null;
    setPopoverSelection(null);
    setDrawerOpen(false);
    setPreferredTab(null);
    setActiveContext(null);
    setTextStatus('idle');
    setTextContent('');
    setTextCached(false);
    setTextError(null);
    setImageStatus('idle');
    setImageRecord(null);
    setImageCached(false);
    setImageError(null);
    setMessages([]);
    setFollowupStatus('idle');
    setFollowupDraftText('');
    setFollowupError(null);
    setVideoJobs([]);
    setActiveVideoJob(null);
    setVideoCached(false);
    setVideoError(null);
    if (videoPollTimerRef.current !== null) {
      window.clearInterval(videoPollTimerRef.current);
      videoPollTimerRef.current = null;
    }
    void refreshHighlights();
    void refreshVideoJobs();

    return () => {
      abortAll();
      if (videoPollTimerRef.current !== null) {
        window.clearInterval(videoPollTimerRef.current);
        videoPollTimerRef.current = null;
      }
    };
  }, [documentId, abortAll, refreshHighlights, refreshVideoJobs]);

  // Attach cached video job if videoJobs finishes loading after openSavedHighlight ran.
  useEffect(() => {
    const highlightId = activeContext?.highlightId;
    if (!highlightId || activeVideoJob) return;
    const match =
      videoJobs.find((j) => j.highlightId === highlightId && j.status === 'completed') ??
      videoJobs.find((j) => j.highlightId === highlightId) ??
      null;
    if (match) {
      setActiveVideoJob(match);
      setVideoCached(match.status === 'completed');
    }
  }, [activeContext?.highlightId, activeVideoJob, videoJobs]);

  const runTextExplain = useCallback(
    async (ctx: ActiveCompanionContext, targetLevel: ExplanationLevel) => {
      textAbortRef.current?.abort();
      const controller = new AbortController();
      textAbortRef.current = controller;

      setTextStatus('loading');
      setTextContent('');
      setTextCached(false);
      setTextError(null);

      try {
        const res = await fetch('/api/explain/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            documentId,
            locator: ctx.locator,
            surroundingContext: ctx.surroundingContext,
            level: targetLevel,
          }),
        });

        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Failed to explain passage'));
        }

        let streamed = '';
        await consumeSseStream(
          res,
          (evt) => {
            if (evt.event === 'chunk') {
              const payload = JSON.parse(evt.data) as { text?: string };
              if (payload.text) {
                streamed += payload.text;
                setTextStatus('streaming');
                setTextContent(streamed);
              }
            } else if (evt.event === 'done') {
              const payload = JSON.parse(evt.data) as {
                highlightId: string;
                explanation: ExplanationRecord;
                cached: boolean;
              };
              setTextStatus('ready');
              setTextContent(payload.explanation.contentMd || streamed);
              setTextCached(Boolean(payload.cached));
              setActiveContext((prev) =>
                prev ? { ...prev, highlightId: payload.highlightId } : prev,
              );
              void refreshHighlights();
            } else if (evt.event === 'error') {
              const payload = JSON.parse(evt.data) as { error?: string };
              throw new Error(payload.error || 'Streaming explanation failed.');
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        setTextStatus('error');
        setTextError(err instanceof Error ? err.message : 'Failed to explain passage.');
      }
    },
    [documentId, refreshHighlights],
  );

  const runImageExplain = useCallback(
    async (ctx: ActiveCompanionContext, targetStyle: ImageStyle, regenerate = false) => {
      imageAbortRef.current?.abort();
      const controller = new AbortController();
      imageAbortRef.current = controller;

      setImageStatus('loading');
      setImageCached(false);
      setImageError(null);

      try {
        const res = await fetch('/api/explain/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            documentId,
            locator: ctx.locator,
            surroundingContext: ctx.surroundingContext,
            style: targetStyle,
            regenerate,
          }),
        });

        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Failed to generate visual'));
        }

        const payload = (await res.json()) as {
          highlightId: string;
          explanation: ExplanationRecord;
          cached: boolean;
        };

        if (controller.signal.aborted) return;
        setImageStatus('ready');
        setImageRecord(payload.explanation);
        setImageCached(Boolean(payload.cached));
        setActiveContext((prev) =>
          prev ? { ...prev, highlightId: payload.highlightId } : prev,
        );
        void refreshHighlights();
      } catch (err) {
        if (controller.signal.aborted) return;
        setImageStatus('error');
        setImageError(err instanceof Error ? err.message : 'Failed to generate visual.');
      }
    },
    [documentId, refreshHighlights],
  );

  // Non-blocking 1200ms polling for any active queued/planning video jobs.
  const backgroundVideoJob =
    (activeVideoJob &&
    (activeVideoJob.status === 'queued' || activeVideoJob.status === 'planning')
      ? activeVideoJob
      : null) ??
    videoJobs.find((j) => j.status === 'queued' || j.status === 'planning') ??
    null;

  useEffect(() => {
    const pollingJobIds = Array.from(
      new Set(
        [
          ...(activeVideoJob ? [activeVideoJob] : []),
          ...videoJobs,
        ]
          .filter((job) => job.status === 'queued' || job.status === 'planning')
          .map((job) => job.id),
      ),
    );

    if (pollingJobIds.length === 0) {
      if (videoPollTimerRef.current !== null) {
        window.clearInterval(videoPollTimerRef.current);
        videoPollTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const pollOnce = async () => {
      for (const jobId of pollingJobIds) {
        try {
          const res = await fetch(`/api/explain/video/${encodeURIComponent(jobId)}`);
          if (!res.ok || cancelled) continue;
          const data = (await res.json()) as { job: VideoJobRecord };
          if (cancelled) return;
          upsertVideoJobInList(data.job);
          setActiveVideoJob((prev) => {
            if (prev?.id === data.job.id) return data.job;
            const ctxHighlightId = activeContextRef.current?.highlightId;
            if (ctxHighlightId && data.job.highlightId === ctxHighlightId) {
              return data.job;
            }
            return prev;
          });
          if (data.job.status === 'completed') {
            void refreshHighlights();
          }
        } catch {
          // ignore transient poll error
        }
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, 1200);
    videoPollTimerRef.current = timer;

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (videoPollTimerRef.current === timer) {
        videoPollTimerRef.current = null;
      }
    };
  }, [activeVideoJob, videoJobs, upsertVideoJobInList, refreshHighlights]);

  const runVideoExplain = useCallback(
    async (ctx: ActiveCompanionContext, regenerate = false) => {
      setVideoError(null);
      setVideoCached(false);
      try {
        const res = await fetch('/api/explain/video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            documentId,
            locator: ctx.locator,
            surroundingContext: ctx.surroundingContext,
            track: 'animated',
            regenerate,
          }),
        });

        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Failed to start video explainer'));
        }

        const payload = (await res.json()) as { job: VideoJobRecord; cached: boolean };
        upsertVideoJobInList(payload.job);
        setActiveVideoJob(payload.job);
        setVideoCached(Boolean(payload.cached));
        if (payload.job.highlightId) {
          setActiveContext((prev) =>
            prev ? { ...prev, highlightId: payload.job.highlightId } : prev,
          );
          void refreshHighlights();
        }
      } catch (err) {
        setVideoError(err instanceof Error ? err.message : 'Failed to start video explainer.');
      }
    },
    [documentId, upsertVideoJobInList, refreshHighlights],
  );

  const cancelVideoJob = useCallback(async () => {
    const job = activeVideoJob;
    if (!job) return;
    try {
      const res = await fetch(`/api/explain/video/${encodeURIComponent(job.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Failed to cancel video job'));
      }
      const payload = (await res.json()) as { job: VideoJobRecord };
      upsertVideoJobInList(payload.job);
      setActiveVideoJob(payload.job);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Failed to cancel video job.');
    }
  }, [activeVideoJob, upsertVideoJobInList]);

  const openSavedHighlight = useCallback(
    (saved: HighlightWithExplanations) => {
      abortAll();
      setPopoverSelection(null);
      onNavigateToHighlightSection?.(saved.section);
      setDrawerOpen(true);
      setActiveContext({
        highlightId: saved.id,
        locator: {
          section: saved.section,
          exact: saved.exact,
          prefix: saved.prefix,
          suffix: saved.suffix,
        },
        surroundingContext: saved.surroundingContext,
      });

      const savedText = saved.explanations.find((e) => e.modality === 'text');
      if (savedText) {
        if (
          savedText.variant === 'simple' ||
          savedText.variant === 'standard' ||
          savedText.variant === 'technical'
        ) {
          setLevel(savedText.variant);
        }
        setTextStatus('ready');
        setTextContent(savedText.contentMd || '');
        setTextCached(true);
        setTextError(null);
      } else {
        setTextStatus('idle');
        setTextContent('');
        setTextCached(false);
        setTextError(null);
      }

      const savedImage = saved.explanations.find((e) => e.modality === 'image');
      if (savedImage) {
        if (
          savedImage.variant === 'diagram' ||
          savedImage.variant === 'metaphor' ||
          savedImage.variant === 'illustration'
        ) {
          setStyle(savedImage.variant);
        }
        setImageStatus('ready');
        setImageRecord(savedImage);
        setImageCached(true);
        setImageError(null);
      } else {
        setImageStatus('idle');
        setImageRecord(null);
        setImageCached(false);
        setImageError(null);
      }

      setMessages(saved.messages);
      setFollowupStatus('idle');
      setFollowupDraftText('');
      setFollowupError(null);

      const savedVideo =
        videoJobs.find((j) => j.highlightId === saved.id && j.status === 'completed') ??
        videoJobs.find((j) => j.highlightId === saved.id) ??
        null;
      setActiveVideoJob(savedVideo);
      setVideoCached(savedVideo?.status === 'completed');
      setVideoError(null);
    },
    [abortAll, onNavigateToHighlightSection, videoJobs],
  );

  // Deep-link support: auto-open a requested highlight once highlights load (zero extra AI calls).
  useEffect(() => {
    if (!initialHighlightId) {
      consumedHighlightRef.current = null;
      return;
    }
    if (consumedHighlightRef.current === initialHighlightId) return;
    const match = highlights.find((h) => h.id === initialHighlightId);
    if (match) {
      consumedHighlightRef.current = initialHighlightId;
      if (initialTab) {
        setPreferredTab(initialTab);
        onConsumeInitialTab?.();
      }
      openSavedHighlight(match);
      onConsumeInitialHighlight?.();
    }
  }, [
    initialHighlightId,
    initialTab,
    highlights,
    openSavedHighlight,
    onConsumeInitialHighlight,
    onConsumeInitialTab,
  ]);

  const triggerActionFromPopover = useCallback(
    (action: ExplanationAction, clearSelection?: () => void) => {
      if (!popoverSelection) return;
      const baseSelection = popoverSelection;

      abortAll();
      setPopoverSelection(null);
      setDrawerOpen(true);
      setMessages([]);
      setFollowupStatus('idle');
      setFollowupDraftText('');
      setFollowupError(null);
      setTextStatus('idle');
      setTextContent('');
      setTextCached(false);
      setTextError(null);
      setImageStatus('idle');
      setImageRecord(null);
      setImageCached(false);
      setImageError(null);
      setActiveVideoJob(null);
      setVideoCached(false);
      setVideoError(null);
      if (action === 'video') {
        setPreferredTab('video');
      }

      clearSelection?.();

      const start = async () => {
        const finalContext = enrichContext
          ? await enrichContext(baseSelection)
          : baseSelection.surroundingContext;
        const ctx: ActiveCompanionContext = {
          highlightId: null,
          locator: baseSelection.locator,
          surroundingContext: finalContext,
        };
        setActiveContext(ctx);
        if (action === 'explain' || action === 'both') {
          void runTextExplain(ctx, level);
        }
        if (action === 'visualize' || action === 'both') {
          void runImageExplain(ctx, style, false);
        }
        if (action === 'video') {
          void runVideoExplain(ctx, false);
        }
      };

      void start();
    },
    [popoverSelection, abortAll, enrichContext, runTextExplain, runImageExplain, runVideoExplain, level, style],
  );

  const askFollowup = useCallback(
    async (question: string) => {
      if (!activeContext?.highlightId) return;
      followupAbortRef.current?.abort();
      const controller = new AbortController();
      followupAbortRef.current = controller;

      setFollowupStatus('streaming');
      setFollowupDraftText('');
      setFollowupError(null);

      try {
        const res = await fetch('/api/explain/text/followup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            highlightId: activeContext.highlightId,
            question,
          }),
        });

        if (!res.ok) {
          throw new Error(await readErrorMessage(res, 'Failed to send follow-up'));
        }

        let streamed = '';
        await consumeSseStream(
          res,
          (evt) => {
            if (evt.event === 'meta') {
              const payload = JSON.parse(evt.data) as { userMessage?: ExplanationMessage };
              if (payload.userMessage) {
                setMessages((prev) => [...prev, payload.userMessage!]);
              }
            } else if (evt.event === 'chunk') {
              const payload = JSON.parse(evt.data) as { text?: string };
              if (payload.text) {
                streamed += payload.text;
                setFollowupDraftText(streamed);
              }
            } else if (evt.event === 'done') {
              const payload = JSON.parse(evt.data) as {
                userMessage?: ExplanationMessage;
                assistantMessage?: ExplanationMessage;
              };
              setMessages((prev) => {
                const withoutPending = prev.filter((m) => !m.id.startsWith('pending-'));
                const next = [...withoutPending];
                if (payload.userMessage) next.push(payload.userMessage);
                if (payload.assistantMessage) next.push(payload.assistantMessage);
                return next;
              });
              setFollowupDraftText('');
              setFollowupStatus('ready');
              void refreshHighlights();
            } else if (evt.event === 'error') {
              const payload = JSON.parse(evt.data) as { error?: string };
              throw new Error(payload.error || 'Follow-up stream error.');
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        setMessages((prev) => prev.filter((m) => !m.id.startsWith('pending-')));
        setFollowupStatus('error');
        setFollowupDraftText('');
        setFollowupError(err instanceof Error ? err.message : 'Failed to answer follow-up.');
      }
    },
    [activeContext?.highlightId, refreshHighlights],
  );

  const deleteActiveHighlight = useCallback(async () => {
    if (!activeContext?.highlightId) return;
    const id = activeContext.highlightId;
    const res = await fetch(`/api/highlights/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(await readErrorMessage(res, 'Failed to delete highlight'));
    }
    abortAll();
    setHighlights((prev) => prev.filter((h) => h.id !== id));
    setVideoJobs((prev) => prev.filter((j) => j.highlightId !== id));
    setActiveVideoJob((prev) => (prev?.highlightId === id ? null : prev));
    setDrawerOpen(false);
    setActiveContext(null);
  }, [activeContext?.highlightId, abortAll]);

  const openBackgroundVideo = useCallback(() => {
    const job = backgroundVideoJob;
    if (!job) return;
    if (job.highlightId) {
      const saved = highlights.find((h) => h.id === job.highlightId);
      if (saved) {
        setPreferredTab('video');
        openSavedHighlight(saved);
        return;
      }
    }
    setActiveVideoJob(job);
    setPreferredTab('video');
    setDrawerOpen(true);
  }, [backgroundVideoJob, highlights, openSavedHighlight]);

  const closeDrawer = useCallback(() => {
    abortAll();
    setPreferredTab(null);
    setDrawerOpen(false);
  }, [abortAll]);

  const consumePreferredTab = useCallback(() => {
    setPreferredTab(null);
  }, []);

  return {
    drawerOpen,
    preferredTab,
    consumePreferredTab,
    drawerWidth,
    setDrawerWidth,
    popoverSelection,
    setPopoverSelection,
    highlights,
    activeContext,
    level,
    textStatus,
    textContent,
    textCached,
    textError,
    style,
    imageStatus,
    imageRecord,
    imageCached,
    imageError,
    messages,
    followupStatus,
    followupDraftText,
    followupError,
    videoJob: activeVideoJob,
    videoCached,
    videoError,
    backgroundVideoJob,
    generateVideo: () => {
      if (activeContext) void runVideoExplain(activeContext, false);
    },
    regenerateVideo: () => {
      if (activeContext) void runVideoExplain(activeContext, true);
    },
    cancelVideo: () => {
      void cancelVideoJob();
    },
    openBackgroundVideo,
    abortAll,
    openSavedHighlight,
    triggerActionFromPopover,
    handleLevelChange: (next: ExplanationLevel) => {
      setLevel(next);
      if (!activeContext) return;
      const cached = findCachedExplanation(highlights, activeContext, 'text', next);
      if (cached) {
        textAbortRef.current?.abort();
        textAbortRef.current = null;
        setTextStatus('ready');
        setTextContent(cached.contentMd || '');
        setTextCached(true);
        setTextError(null);
        return;
      }
      void runTextExplain(activeContext, next);
    },
    handleStyleChange: (next: ImageStyle) => {
      setStyle(next);
      if (!activeContext) return;
      const cached = findCachedExplanation(highlights, activeContext, 'image', next);
      if (cached) {
        imageAbortRef.current?.abort();
        imageAbortRef.current = null;
        setImageStatus('ready');
        setImageRecord(cached);
        setImageCached(true);
        setImageError(null);
        return;
      }
      void runImageExplain(activeContext, next, false);
    },
    retryText: () => {
      if (activeContext) void runTextExplain(activeContext, level);
    },
    stopText: () => {
      textAbortRef.current?.abort();
      setTextStatus(textContent ? 'ready' : 'idle');
    },
    retryImage: () => {
      if (activeContext) void runImageExplain(activeContext, style, false);
    },
    regenerateImage: () => {
      if (activeContext) void runImageExplain(activeContext, style, true);
    },
    stopImage: () => {
      imageAbortRef.current?.abort();
      setImageStatus(imageRecord ? 'ready' : 'idle');
    },
    askFollowup,
    stopFollowup: () => {
      followupAbortRef.current?.abort();
      setMessages((prev) => prev.filter((m) => !m.id.startsWith('pending-')));
      setFollowupStatus('idle');
      setFollowupDraftText('');
    },
    deleteActiveHighlight,
    closeDrawer,
  };
}
