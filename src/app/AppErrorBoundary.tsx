import { Component, type ComponentChildren } from 'preact';

export interface AppErrorBoundaryProps {
  readonly children: ComponentChildren;
}

interface AppErrorBoundaryState {
  readonly error: Error | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { error: null };

  static override getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error): void {
    console.error('Komari Pane component failed', error);
  }

  override render(): ComponentChildren {
    if (!this.state.error) return this.props.children;
    return (
      <main class="mx-auto flex max-w-sm flex-col items-start gap-3 px-5 py-12">
        <h1 class="sg-text-balance text-lg font-semibold leading-[1.2] tracking-[-0.02em]">Komari Monitor</h1>
        <p role="alert" class="sg-text-pretty text-xs leading-[1.5] text-muted-foreground">无法加载监控面板。 Could not load the dashboard.</p>
        <button
          type="button"
          data-slot="button"
          data-variant="outline"
          class="rounded-lg border px-3 py-1.5 text-xs font-medium"
          onClick={() => location.reload()}
        >
          重新加载 / Reload
        </button>
      </main>
    );
  }
}
