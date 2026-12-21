import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Log critical env var status on startup
    if (!process.env.MONGODB_DB) {
      console.error('🚨 CRITICAL: MONGODB_DB is not set! App will connect to wrong database. Set MONGODB_DB=airesume');
    } else {
      console.log(`[Startup] MONGODB_DB=${process.env.MONGODB_DB}`);
    }

    Sentry.init({
      dsn: "https://88b1aba46950f4d42ae02febd2ae0e8a@o4511432633679872.ingest.de.sentry.io/4511432660156496",
      // Errors are always captured; only traces are sampled down in production.
      tracesSampleRate: process.env.NODE_ENV === 'development' ? 1 : 0.1,
      enableLogs: true,
      // Resume/application payloads are sensitive — do not attach request bodies, IPs or cookies.
      sendDefaultPii: false,
    });

    // Connect to MongoDB on server boot so workers and early queries never buffer or timeout
    try {
      const { getConnection } = await import('./lib/database');
      await getConnection();
      console.log('[Startup] MongoDB connection established successfully');
    } catch (err) {
      console.error('[Startup] Failed to connect to MongoDB on startup:', err);
    }

    // Background loops (application queue, Playwright automation, email delivery, reconciliation)
    // live in the separate private worker service (resumebuilder-worker).

    // Pre-load ingestion worker settings from DB into sync cache (delayed to allow MongoDB connection)
    setTimeout(async () => {
      try {
        const mongoose = await import('mongoose');
        if (mongoose.default.connection.readyState !== 1) {
          console.log('[Startup] MongoDB not connected yet, skipping ingestion settings load');
          return;
        }
        const { refreshSettingsCache } = await import('./lib/ingestion/engine');
        await refreshSettingsCache();
        console.log('[Startup] Ingestion settings loaded from DB');
      } catch (err) {
        console.warn('[Startup] Could not load ingestion settings from DB (will use defaults):', err);
      }
    }, 5000);
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    Sentry.init({
      dsn: "https://88b1aba46950f4d42ae02febd2ae0e8a@o4511432633679872.ingest.de.sentry.io/4511432660156496",
      tracesSampleRate: process.env.NODE_ENV === 'development' ? 1 : 0.1,
      enableLogs: true,
      sendDefaultPii: false,
    });
  }
}

export const onRequestError = Sentry.captureRequestError;
