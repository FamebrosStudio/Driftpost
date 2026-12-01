import React, { useEffect, useState } from 'react';

export default function PageLoading({ label = 'Loading this page…' }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <main className="page-loading" role="status" aria-live="polite" aria-busy="true">
      <div className="page-loading-card">
        <img className="logo-img logo-d" src="/logo-dark-620.png" width="1984" height="512" alt="Driftpost" />
        <img className="logo-img logo-l" src="/logo-light.png" width="1908" height="512" alt="Driftpost" />
        <span>{label}</span>
        <div className="page-loading-skeleton" aria-hidden="true">
          <i /><i /><i />
        </div>
      </div>
      {slow && (
        <div className="page-loading-recovery">
          <p>This is taking longer than expected. Reload Driftpost to retry this page.</p>
          <button type="button" onClick={() => window.location.reload()}>Reload page</button>
          <a href="/">Go to home</a>
        </div>
      )}
    </main>
  );
}
