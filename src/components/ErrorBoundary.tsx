import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number | null;
  onBack?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred while rendering this reader.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Reader ErrorBoundary caught error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleBack = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onBack?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-canvas)] px-4 py-12 text-[var(--text-ink)]">
        <div
          role="alert"
          className="editorial-card w-full max-w-md rounded-2xl p-7 text-center"
        >
          <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <h1 className="mt-4 font-serif text-2xl font-medium tracking-[-0.02em]">
            This reader ran into a snag
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
            {this.state.errorMessage}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {this.props.onBack && (
              <button
                type="button"
                onClick={this.handleBack}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-border)] bg-[var(--surface-card)] px-4 text-xs font-semibold text-[var(--text-ink)] hover:bg-[var(--surface-subtle)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to library</span>
              </button>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--text-ink)] px-4 text-xs font-semibold text-[var(--surface-canvas)] hover:opacity-90"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Reload</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
