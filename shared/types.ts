export type DocumentFormat = 'pdf' | 'epub' | 'txt' | 'md';

export type ExplanationLevel = 'simple' | 'standard' | 'technical';

export type ImageStyle = 'diagram' | 'metaphor' | 'illustration';

export type ReadingTheme = 'light' | 'sepia' | 'dark';

export type ExplanationModality = 'text' | 'image';

export type ExplanationAction = 'explain' | 'visualize' | 'both' | 'video';

export type VideoTrack = 'animated' | 'cinematic';

export type VideoJobStatus = 'queued' | 'planning' | 'completed' | 'failed' | 'cancelled';

export type VideoDiagram =
  | {
      kind: 'flow';
      steps: Array<{ label: string; detail?: string; highlight?: boolean }>;
    }
  | {
      kind: 'cycle';
      steps: Array<{ label: string; highlight?: boolean }>;
      centerLabel?: string;
    }
  | {
      kind: 'comparison';
      leftTitle: string;
      leftPoints: string[];
      rightTitle: string;
      rightPoints: string[];
    }
  | {
      kind: 'timeline';
      events: Array<{ label: string; note?: string; active?: boolean }>;
    }
  | {
      kind: 'curve';
      title: string;
      xLabel: string;
      yLabel: string;
      series: Array<{
        label: string;
        points: Array<{ x: number; y: number }>;
        accent?: boolean;
      }>;
    };

export interface VideoBeat {
  id: string;
  title: string;
  durationSec: number;
  narration: string;
  callout: string;
  diagram: VideoDiagram;
}

export interface VideoStoryboard {
  title: string;
  summary: string;
  totalDurationSec: number;
  beats: VideoBeat[];
}

export interface VideoJobRecord {
  id: string;
  documentId: string;
  highlightId: string | null;
  cacheKey: string;
  track: VideoTrack;
  status: VideoJobStatus;
  progressLabel: string | null;
  storyboard: VideoStoryboard | null;
  modelUsed: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExplainVideoRequest {
  documentId: string;
  locator: TextLocator;
  surroundingContext: string;
  track?: VideoTrack;
  regenerate?: boolean;
}

export type DocumentPageSource = 'text' | 'pdf' | 'epub' | 'ocr';

export type SearchResultKind = 'document' | 'highlight' | 'explanation' | 'message';

export interface SearchSnippetPart {
  text: string;
  match: boolean;
}

export interface SearchResultItem {
  kind: SearchResultKind;
  documentId: string;
  documentTitle: string;
  documentFormat: DocumentFormat;
  highlightId: string | null;
  section: number;
  snippetParts: SearchSnippetPart[];
  score: number;
}

export interface SearchResponse {
  query: string;
  results: SearchResultItem[];
}

export interface OcrPageResponse {
  page: number;
  text: string | null;
  cached: boolean;
}

export interface TocEntry {
  title: string;
  level: number;
  section: number;
}

export interface TextLocator {
  section: number;
  exact: string;
  prefix: string;
  suffix: string;
}

export interface ViewportRect {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
}

export interface SelectionEvent {
  selectionText: string;
  surroundingContext: string;
  locator: TextLocator;
  viewportRect: ViewportRect;
}

export interface DocumentSummary {
  id: string;
  title: string;
  author: string | null;
  format: DocumentFormat;
  byteSize: number;
  pageCount: number | null;
  needsOcr: boolean;
  progressSection: number;
  progressPercent: number;
  highlightCount: number;
  createdAt: string;
  lastOpenedAt: string | null;
}

export interface RecentHighlightSummary {
  id: string;
  documentId: string;
  documentTitle: string;
  documentFormat: DocumentFormat;
  section: number;
  exact: string;
  snippet: string;
  hasText: boolean;
  hasImage: boolean;
  hasVideo: boolean;
  createdAt: string;
}

export interface DocumentRecord extends DocumentSummary {
  storageKey: string;
  sha256: string;
  toc: TocEntry[];
}

export interface HighlightRecord {
  id: string;
  documentId: string;
  section: number;
  exact: string;
  prefix: string;
  suffix: string;
  surroundingContext: string;
  createdAt: string;
}

export interface ExplanationRecord {
  id: string;
  highlightId: string;
  cacheKey: string;
  modality: ExplanationModality;
  variant: string;
  promptVersion: string;
  contentMd: string | null;
  caption: string | null;
  assetUrl: string | null;
  visualPrompt: string | null;
  modelUsed: string | null;
  createdAt: string;
}

export interface ExplanationMessage {
  id: string;
  highlightId: string;
  role: 'user' | 'assistant';
  contentMd: string;
  createdAt: string;
}

export interface HighlightWithExplanations extends HighlightRecord {
  explanations: ExplanationRecord[];
  messages: ExplanationMessage[];
}

export interface ExplainTextRequest {
  documentId: string;
  locator: TextLocator;
  surroundingContext: string;
  level: ExplanationLevel;
}

export interface ExplainImageRequest {
  documentId: string;
  locator: TextLocator;
  surroundingContext: string;
  style: ImageStyle;
  regenerate?: boolean;
}

export interface FollowUpRequest {
  highlightId: string;
  question: string;
}

export interface UploadDocumentResponse {
  document: DocumentRecord;
  deduplicated: boolean;
}

export interface HealthResponse {
  ok: boolean;
  aiConfigured: boolean;
  storageReady: boolean;
  dbReady: boolean;
  nodeVersion: string;
  models: {
    text: string;
    image: string;
  };
}

export type ExplanationState =
  | { status: 'idle' }
  | { status: 'popover'; selection: SelectionEvent }
  | { status: 'loading'; selection: SelectionEvent; modality: ExplanationAction }
  | {
      status: 'streaming';
      selection: SelectionEvent;
      modality: ExplanationAction;
      partialContent: string;
    }
  | {
      status: 'ready';
      selection: SelectionEvent;
      modality: ExplanationAction;
      contentMd: string;
      caption?: string;
      assetUrl?: string;
      highlightId?: string;
      cached?: boolean;
    }
  | {
      status: 'error';
      selection: SelectionEvent;
      modality: ExplanationAction;
      message: string;
    };

export const MIN_SELECTION_CHARS = 2;
export const MAX_SELECTION_CHARS = 1500;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const CONTEXT_WINDOW_CHARS = 3500;
export const LOCATOR_CONTEXT_CHARS = 32;
export const MAX_LOCATOR_AFFIX_CHARS = 128;
export const MIN_FOLLOWUP_CHARS = 2;
export const MAX_FOLLOWUP_CHARS = 1000;
export const MAX_FOLLOWUP_HISTORY = 12;
