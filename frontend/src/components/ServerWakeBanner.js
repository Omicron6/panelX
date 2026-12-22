import React, { useEffect, useState } from 'react';
import { WAKING_EVENT_NAME } from '@/lib/api';

// Shown while a request is slow or retrying because the free-tier backend is waking up.
const ServerWakeBanner = () => {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    const handler = (event) => setWaking(Boolean(event.detail?.waking));
    window.addEventListener(WAKING_EVENT_NAME, handler);
    return () => window.removeEventListener(WAKING_EVENT_NAME, handler);
  }, []);

  if (!waking) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 left-0 right-0 z-[200] flex items-center justify-center gap-3 bg-amber-500 px-4 py-2 text-sm font-semibold text-gray-950 shadow-lg"
    >
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-gray-950 border-t-transparent" />
      <span>Waking up the server. This can take up to a minute after a quiet period. Please wait, we will retry automatically.</span>
    </div>
  );
};

export default ServerWakeBanner;
