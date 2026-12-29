import React, { useEffect, useState } from 'react';
import { getInitials, getStableColor } from '../../utils/avatarHelpers';

export interface UserAvatarProps {
  user?: {
    name?: string | null;
    displayName?: string | null;
    email?: string | null;
    photoURL?: string | null;
    photoUrl?: string | null;
    avatarColor?: string | null;
  } | null;
  sizeClass?: string;
  textClass?: string;
  shapeClass?: string;
  className?: string;
  alt?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  user,
  sizeClass = 'w-9 h-9',
  textClass = 'text-xs',
  shapeClass = 'rounded-full',
  className = '',
  alt,
}) => {
  const photo = user?.photoURL || user?.photoUrl || '';
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photo]);

  const displayName = user?.name || user?.displayName || user?.email || '?';
  const seed = user?.name || user?.email || displayName;

  if (photo && !imgFailed) {
    return (
      <img
        src={photo}
        alt={alt || displayName}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} ${shapeClass} object-cover border border-slate-200/80 shadow-xs shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      style={{ backgroundColor: user?.avatarColor || getStableColor(seed) }}
      className={`${sizeClass} ${shapeClass} flex items-center justify-center text-white font-bold ${textClass} shadow-xs shrink-0 ${className}`}
      title={displayName}
    >
      {getInitials(displayName)}
    </div>
  );
};

export default UserAvatar;
