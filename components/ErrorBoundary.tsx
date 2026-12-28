import React from 'react';

interface ErrorBoundaryProps {
  children: any;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  declare props: ErrorBoundaryProps;
  declare setState: (state: Partial<ErrorBoundaryState>) => void;
  state: ErrorBoundaryState;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: any): ErrorBoundaryState {
    const message =
      error && typeof error.message === 'string' && error.message.trim()
        ? error.message.trim()
        : 'An unexpected error prevented the portal from loading.';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: any, info: any) {
    console.error('[ErrorBoundary] Uncaught application error:', error, info);
  }

  handleReload = () => {
    try {
      window.location.reload();
    } catch {
      this.setState({ hasError: false, errorMessage: '' });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-brand-black text-brand-textPrimary flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-brand-dark border border-brand-border rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <h1 className="text-xl font-bold tracking-tight">Something went wrong</h1>
            <p className="text-sm text-brand-textSecondary leading-relaxed">
              The portal ran into an issue while loading. Please reload the page or try switching networks (e.g. Wi-Fi or another carrier).
            </p>
            {this.state.errorMessage && (
              <p className="text-xs text-brand-textSecondary/80 bg-brand-surface border border-brand-border rounded-xl px-3 py-2 break-words">
                {this.state.errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full bg-brand-accent text-brand-accentText font-bold py-3 px-4 rounded-xl hover:bg-brand-accentHover transition-colors"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
