export type DocumentFormat = 'pdf' | 'epub' | 'txt' | 'md';

export type ExplanationLevel = 'simple' | 'standard' | 'technical';

export type ImageStyle = 'diagram' | 'metaphor' | 'illustration';

export type ReadingTheme = 'light' | 'sepia' | 'dark';

export type ExplanationModality = 'explain' | 'visualize' | 'both';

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
  progressSection: number;
  createdAt: string;
  lastOpenedAt: string | null;
}

export interface DocumentRecord extends DocumentSummary {
  storageKey: string;
  sha256: string;
  toc: TocEntry[];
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
  | { status: 'loading'; selection: SelectionEvent; modality: ExplanationModality }
  | {
      status: 'streaming';
      selection: SelectionEvent;
      modality: ExplanationModality;
      partialContent: string;
    }
  | {
      status: 'ready';
      selection: SelectionEvent;
      modality: ExplanationModality;
      contentMd: string;
      caption?: string;
      assetUrl?: string;
    }
  | {
      status: 'error';
      selection: SelectionEvent;
      modality: ExplanationModality;
      message: string;
    };

export const MIN_SELECTION_CHARS = 2;
export const MAX_SELECTION_CHARS = 1500;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const CONTEXT_WINDOW_CHARS = 3500;
export const LOCATOR_CONTEXT_CHARS = 32;
