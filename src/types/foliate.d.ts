declare module 'foliate-js/view.js' {
  export interface FoliateTOCItem {
    label?: string;
    href?: string;
    subitems?: FoliateTOCItem[] | null;
  }

  export interface FoliateRendererElement extends HTMLElement {
    setStyles?(styles: string | string[]): void;
    goTo(target: number | { index: number; anchor?: unknown }): Promise<void>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
    getContents(): Array<{ doc: Document; index: number; overlayer?: unknown }>;
    destroy?(): void;
  }

  export interface FoliateBook {
    sections?: Array<{ id?: string; linear?: string }>;
    toc?: FoliateTOCItem[];
    metadata?: { title?: string; author?: unknown };
  }

  export interface FoliateViewElement extends HTMLElement {
    book?: FoliateBook;
    renderer?: FoliateRendererElement;
    open(book: File | Blob | string): Promise<void>;
    init(opts?: { lastLocation?: unknown; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: number | string): Promise<unknown>;
    prev(distance?: number): Promise<void>;
    next(distance?: number): Promise<void>;
  }

  export const View: {
    new (): FoliateViewElement;
  };
}
