import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = 'Ha ocurrido un error inesperado.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed.error) {
        message = parsed.error;
      }
    } catch {
      if (error.message) message = error.message;
    }
    return { hasError: true, message };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-[#F5F5F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121212] border border-[#262626] rounded-xl p-6 text-center space-y-4">
            <h2 className="font-wordmark text-2xl font-bold italic">By Oussama</h2>
            <p className="text-sm text-[#A8A8A8] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-white text-sm font-semibold transition-colors"
            >
              Recargar aplicación
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
