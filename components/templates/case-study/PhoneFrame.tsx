import React from 'react';
import { ExternalLink } from 'lucide-react';
import { SanityImage } from '@/types/sanity';
import { urlFor } from '@/services/cmsService';
import { getImageSize } from './imageSize';

interface PhoneFrameProps {
  image: SanityImage;
  websiteUrl?: string | null;
}

/** Tylko http(s): adres z CMS trafia do href, więc `javascript:` i spółka odpadają. */
const isHttpUrl = (url?: string | null): url is string =>
  typeof url === 'string' && /^https?:\/\//i.test(url.trim());

/**
 * Ramka telefonu w CSS z przewijanym zrzutem strony w środku. Zamiast iframe, bo strony
 * klientów blokują osadzanie (X-Frame-Options / frame-ancestors).
 */
const PhoneFrame: React.FC<PhoneFrameProps> = ({ image, websiteUrl }) => {
  const size = getImageSize(image);

  return (
    <div className="mx-auto w-full max-w-[280px]">
      <div className="relative rounded-[2.75rem] border-[10px] border-dark bg-dark p-0 shadow-2xl">
        <div
          aria-hidden="true"
          className="absolute left-1/2 top-0 z-10 h-5 w-28 -translate-x-1/2 rounded-b-2xl bg-dark"
        />
        <div
          role="region"
          aria-label="Podgląd strony w telefonie — przewiń"
          tabIndex={0}
          className="h-[480px] overflow-y-auto overscroll-contain rounded-[2rem] bg-white focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-secondary"
        >
          <img
            src={urlFor(image).width(780).url()}
            alt={image.alt || 'Zrzut strony w telefonie'}
            width={size?.width}
            height={size?.height}
            loading="lazy"
            decoding="async"
            className="block h-auto w-full"
          />
        </div>
      </div>
      {isHttpUrl(websiteUrl) && (
        <a
          href={websiteUrl.trim()}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 flex items-center justify-center gap-2 text-sm font-bold text-secondary underline-offset-4 hover:underline"
        >
          Otwórz działającą stronę <ExternalLink size={16} aria-hidden="true" />
        </a>
      )}
    </div>
  );
};

export default PhoneFrame;
