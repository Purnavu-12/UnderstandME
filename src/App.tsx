import { type ReactNode, useEffect, useState } from 'react';
import { AlertTriangle, BookOpen, Database, FileText, HardDrive, Sparkles } from 'lucide-react';

interface HealthResponse {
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

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Health check failed with HTTP ${res.status}`);
        }
        return (await res.json()) as HealthResponse;
      })
      .then((data) => {
        setHealth(data);
        setHealthError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setHealthError(err instanceof Error ? err.message : 'Unable to reach server health check.');
      });

    return () => controller.abort();
  }, []);

  const showSetupBanner = health !== null && !health.aiConfigured;

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)]">
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)]/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-accent)] text-[var(--color-ink)]"
            >
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="font-serif text-xl font-semibold tracking-tight">UnderstandME</span>
          </div>
          <span className="rounded-full border border-[var(--color-border)] px-3 py-1 text-xs font-medium text-[var(--color-muted)]">
            Local-first · Phase 1
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-14 sm:py-20">
        {showSetupBanner && (
          <div
            role="status"
            className="mb-10 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Gemini API key not configured</p>
              <p className="mt-0.5 leading-relaxed text-amber-900">
                Add <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs">GEMINI_API_KEY</code> to{' '}
                <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs">.env.local</code> and restart the
                server to enable on-demand AI explanations and visual context.
              </p>
            </div>
          </div>
        )}

        {healthError && (
          <div
            role="alert"
            className="mb-10 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-red-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            <div>
              <p className="font-semibold">Server health check unavailable</p>
              <p className="mt-0.5">{healthError}</p>
            </div>
          </div>
        )}

        <section className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--color-muted)]">
            Interactive Reading Workspace
          </p>
          <h1 className="mt-3 font-serif text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Read deeply. Understand{' '}
            <mark className="rounded-sm bg-[var(--color-accent)] px-1.5 py-0.5 text-[var(--color-ink)]">
              on demand
            </mark>
            .
          </h1>
          <p className="mt-6 font-serif text-lg leading-8 text-[var(--color-muted)]">
            UnderstandME is a calm, local-first reading workspace built around your own documents. Files live inside a
            local <code className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-sm">data/</code> folder and index
            into built-in SQLite—no accounts, no cloud lock-in, and no surprise background API calls while you read.
          </p>
        </section>

        <section aria-label="System status" className="mt-12 grid gap-3 sm:grid-cols-3">
          <StatusCard
            icon={<Sparkles className="h-4 w-4" />}
            label="AI Service"
            value={health ? (health.aiConfigured ? 'Configured' : 'Needs API key') : 'Checking…'}
            ready={health?.aiConfigured ?? false}
          />
          <StatusCard
            icon={<Database className="h-4 w-4" />}
            label="SQLite Store"
            value={health ? (health.dbReady ? 'Ready' : 'Scheduled M1') : 'Checking…'}
            ready={health?.dbReady ?? false}
          />
          <StatusCard
            icon={<HardDrive className="h-4 w-4" />}
            label="Local Storage"
            value={health ? (health.storageReady ? 'Ready' : 'Scheduled M1') : 'Checking…'}
            ready={health?.storageReady ?? false}
          />
        </section>

        <section className="mt-12 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 sm:p-8">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-[var(--color-muted)]" />
            <h2>Phase 1 Roadmap</h2>
          </div>
          <ol className="mt-4 space-y-3 text-sm leading-6 text-[var(--color-muted)]">
            <li className="flex items-baseline gap-3">
              <span className="inline-block w-14 shrink-0 font-mono text-xs font-semibold text-[var(--color-ink)]">
                M0
              </span>
              <span>Clean local-first baseline, strict TypeScript, health endpoint, and editorial shell.</span>
            </li>
            <li className="flex items-baseline gap-3">
              <span className="inline-block w-14 shrink-0 font-mono text-xs font-semibold text-[var(--color-ink)]">
                M1
              </span>
              <span>
                <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs">shared/types.ts</code>,{' '}
                <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs">server/db.ts</code>,{' '}
                <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-xs">server/storage.ts</code>, and
                TXT / Markdown upload &amp; reader slice.
              </span>
            </li>
            <li className="flex items-baseline gap-3">
              <span className="inline-block w-14 shrink-0 font-mono text-xs font-semibold text-[var(--color-ink)]">
                Next
              </span>
              <span>PDF reading, followed by EPUB support via foliate-js. Phase 2 video workflows deferred.</span>
            </li>
          </ol>
          {health && (
            <p className="mt-6 border-t border-[var(--color-border)] pt-4 font-mono text-xs text-[var(--color-muted)]">
              Node {health.nodeVersion} · text: {health.models.text} · image: {health.models.image}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

interface StatusCardProps {
  icon: ReactNode;
  label: string;
  value: string;
  ready: boolean;
}

function StatusCard({ icon, label, value, ready }: StatusCardProps) {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
      <div className="flex items-center justify-between text-[var(--color-muted)]">
        <span className="text-xs font-medium uppercase tracking-wider">{label}</span>
        {icon}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${ready ? 'bg-emerald-500' : 'bg-amber-400'}`}
        />
        <span className="text-sm font-semibold text-[var(--color-ink)]">{value}</span>
      </div>
    </div>
  );
}
