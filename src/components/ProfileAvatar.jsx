import React, { useState } from 'react';
import { UserRound } from 'lucide-react';

export default function ProfileAvatar({ src, className = '', alt = '' }) {
  const [failedSrc, setFailedSrc] = useState('');
  const failed = !src || failedSrc === src;
  return (
    <span className={`profile-avatar ${className}`.trim()} aria-hidden="true">
      {failed
        ? <UserRound size={20} strokeWidth={1.8} />
        : <img src={src} alt={alt} onError={() => setFailedSrc(src)} />}
    </span>
  );
}
