import React, { useId, useState } from 'react';
import { SanityImage } from '@/types/sanity';
import { urlFor } from '@/services/cmsService';
import { getImageSize } from './imageSize';

interface BeforeAfterSliderProps {
  before: SanityImage;
  after: SanityImage;
  beforeLabel?: string;
  afterLabel?: string;
  caption?: string;
}

const DEFAULT_RATIO = { width: 16, height: 10 };

/**
 * Suwak przed/po. Dwa obrazy leżą jeden na drugim; górny („Przed”) jest przycinany od prawej
 * (`clip-path: inset(0 X% 0 0)`), więc lewa część widoku = „Przed”, prawa = „Po”. Sterowanie to
 * natywny <input type="range"> rozciągnięty na cały obszar (strzałki, Home/End, dotyk i mysz
 * działają bez kodu). Bez animacji, więc prefers-reduced-motion nie wymaga osobnej ścieżki.
 */
const BeforeAfterSlider: React.FC<BeforeAfterSliderProps> = ({
  before,
  after,
  beforeLabel = 'Przed',
  afterLabel = 'Po',
  caption,
}) => {
  const [value, setValue] = useState(50);
  const captionId = useId();
  const size = getImageSize(before) ?? getImageSize(after) ?? DEFAULT_RATIO;
  const clip = `inset(0 ${100 - value}% 0 0)`;

  return (
    <figure className="m-0" aria-describedby={caption ? captionId : undefined}>
      <div
        className="relative w-full overflow-hidden rounded-3xl bg-gray-100 shadow-xl select-none"
        style={{ aspectRatio: `${size.width} / ${size.height}` }}
      >
        <img
          src={urlFor(after).width(1600).url()}
          alt={after.alt || afterLabel}
          width={size.width}
          height={size.height}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <img
          data-testid="before-image"
          data-clip={clip}
          src={urlFor(before).width(1600).url()}
          alt={before.alt || beforeLabel}
          width={size.width}
          height={size.height}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
          style={{ clipPath: clip }}
        />

        <span className="pointer-events-none absolute left-3 top-3 rounded-lg bg-dark/85 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">
          {beforeLabel}
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-lg bg-dark/85 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">
          {afterLabel}
        </span>

        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
          aria-label="Porównanie: przed i po"
          aria-valuetext={`${value}% widoku: ${beforeLabel}`}
          className="peer absolute inset-0 z-20 m-0 h-full w-full cursor-ew-resize opacity-0"
        />

        {/* Uchwyt jest tylko wskaźnikiem; fokus klawiatury z peera (input) rysuje obwódkę. */}
        <div
          aria-hidden="true"
          data-testid="before-after-handle"
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)] peer-focus-visible:shadow-[0_0_0_3px_#1d4ed8]"
          style={{ left: `${value}%` }}
        >
          <span className="absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-dark text-xs font-black text-white shadow-lg">
            <span aria-hidden="true">&#8596;</span>
          </span>
        </div>
      </div>
      {caption && (
        <figcaption id={captionId} className="mt-3 text-center text-sm text-gray-600">
          {caption}
        </figcaption>
      )}
    </figure>
  );
};

export default BeforeAfterSlider;
