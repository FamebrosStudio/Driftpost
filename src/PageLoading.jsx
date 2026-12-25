import React, { useEffect, useState } from 'react';
import './components/skeleton.css';

export default function PageLoading({ label = 'Loading this page…' }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="dp-route-loading" role="status" aria-live="polite" aria-busy="true" aria-label={label}>
      <div className="dp-route-bar" aria-hidden="true" />
      {slow && (
        <div className="page-loading-recovery">
          <p>This is taking longer than expected. Reload Driftpost to retry this page.</p>
          <button type="button" onClick={() => window.location.reload()}>Reload page</button>
          <a href="/">Go to home</a>
        </div>
      )}
    </div>
  );
}
