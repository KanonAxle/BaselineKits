'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { getBanners, type StorefrontBanner } from '../../lib/api';

export default function AnnouncementBar() {
  const pathname = usePathname();
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');
  const [banners, setBanners] = useState<Pick<StorefrontBanner, 'id' | 'message'>[]>([]);
  useEffect(() => {
    if (isAdmin) return;
    let active = true;
    getBanners().then(data => { if (active) setBanners(data); })
      .catch(error => console.error('Unable to load storefront banners:', error));
    return () => { active = false; };
  }, [isAdmin]);
  if (isAdmin) return null;
  return <>{banners.map(banner => (
    <div key={banner.id} className="bg-orange-600 px-4 py-2 text-center text-sm font-semibold text-white">
      {banner.message}
    </div>
  ))}</>;
}
