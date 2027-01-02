import React, { useMemo, useRef } from 'react';
import { Link } from 'react-router';
import BlurImage from '../BlurImage/BlurImage';
import useDeviceProfile from '../../hooks/useLowPower.js';
import useInViewOnce from '../../hooks/useInViewOnce.js';
import TeamCarousel from './TeamCarousel';
import { cardData, cubeSlides, advisor } from '../../data/team.js';
import { desktopCardData, desktopCubeSlides } from './desktopTeamData.js';
import { isTouchPrimary } from '../../utils/viewportPolicy.js';

import MeetTheTeam from '../../assets/MeetTheTeam.svg';

function Execom() {
  const { lowPower, reducedMotion } = useDeviceProfile();
  const disableAutoplay = reducedMotion;
  // Keep user-driven 3D rotation available when reduced motion is requested;
  // autoplay remains disabled, while performance-only profiles stay flat.
  const flatCube = lowPower && !reducedMotion;
  const [activeCube, setActiveCube] = React.useState(0);
  // Shared WCAG 2.2.2 autoplay-pause state for both responsive instances.
  const [autoplayPaused, setAutoplayPaused] = React.useState(false);
  // Each TeamCarousel marks itself interacted on pointer use via useCarouselKeyboard.

  // Advisor portrait color policy: hover-reveal on desktop (mouse exists),
  // reveal-once-when-scrolled-into-view on touch (no hover to reveal with).
  const advisorBannerRef = useRef(null);
  const advisorInView = useInViewOnce(advisorBannerRef);
  const touch = useMemo(() => isTouchPrimary(), []);

  // The section id lives on the ScrollGate wrapper in App.jsx, not here —
  // the wrapper is always present, so anchors/scrollspy always find it.
  return (
    <section className="min-h-full flex flex-col pt-10 pb-20 overflow-hidden scroll-mt-24">
      {/* Advisor banner — separate thin strip at the top of the section */}
      <div
        ref={advisorBannerRef}
        className="m-auto w-[90%] sm:w-5/6 md:w-4/5 px-2 pb-10"
        role="group"
        aria-label="Advisor"
      >
        <div className="relative bg-gradient-to-br from-[#1b1b1f] to-[#121215] border border-white/10 rounded-3xl overflow-hidden flex items-stretch group shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
          {/* Ambient accent glows — decorative, purely visual */}
          <div
            aria-hidden="true"
            className="absolute -top-16 -left-16 w-64 h-64 bg-[#007aff]/15 blur-[80px] rounded-full pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-24 right-0 w-72 h-48 bg-cyan-500/10 blur-[90px] rounded-full pointer-events-none"
          />

          {/* Framed portrait — grayscale until hover (desktop) or until the
              banner first scrolls into view (touch, where hover never fires). */}
          <div className="relative w-28 sm:w-40 md:w-52 shrink-0 p-3 sm:p-4">
            <div className="relative h-full min-h-28 overflow-hidden rounded-2xl ring-1 ring-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.5)]">
              {/* Portrait widths: w-28/sm:w-40/md:w-52 (~112-208px) — 1x
                  viewports download the 400w srcset candidate. */}
              <BlurImage
                className={`advisor-photo object-cover object-top w-full h-full ${
                  touch
                    ? advisorInView
                      ? 'filter-none'
                      : 'grayscale'
                    : 'grayscale group-hover:filter-none card-hover'
                } transition-all duration-600`}
                src={advisor.img}
                srcSet={advisor.srcset}
                sizes="(min-width: 768px) 220px, (min-width: 640px) 170px, 130px"
                blurSrc={advisor.blur}
                alt={advisor.name}
                loading="lazy"
                decoding="async"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-black/30 to-transparent pointer-events-none"
              />
            </div>
          </div>

          {/* Copy */}
          <div className="relative flex-1 flex flex-col justify-center py-5 pr-5 md:pr-8">
            <span className="inline-flex self-start items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#007aff]/10 border border-[#007aff]/25 text-[#007aff] text-[10px] font-semibold uppercase tracking-[0.22em]">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="w-3 h-3" fill="currentColor">
                <path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z" />
              </svg>
              Advisor
            </span>
            <div className="mt-3 text-xl sm:text-2xl font-semibold italic bg-gradient-to-r from-white via-white to-gray-400 bg-clip-text text-transparent">
              {advisor.name}
            </div>
            <div
              aria-hidden="true"
              className="mt-2 w-10 h-px bg-gradient-to-r from-[#007aff]/70 to-transparent"
            />
            <p className="mt-3 text-gray-400 text-xs sm:text-sm leading-relaxed max-w-2xl border-l-2 border-[#007aff]/30 pl-3">
              Guiding wisdom behind FOCES — the team looks to Gopakumar Sir for direction,
              mentorship, and the steady hand that keeps our community events running.
            </p>
          </div>
        </div>
      </div>

      {/* Section Header */}
      <div className="flex items-center h-36 pl-6 lg:pl-40 pt-6 pb-12 relative">
        <div className="w-5 h-16 bg-[#4f4f54] relative"></div>
        <div className="absolute w-46 h-6 pl-2.5">
          <img
            src={MeetTheTeam}
            alt="Meet The Team"
            className="meet-the-team-title"
            loading="lazy"
            decoding="async"
          />
        </div>
      </div>

      {/* Both TeamCarousel instances stay in the DOM; CSS hides the inactive
          one (sm:block / sm:hidden). E2E selectors (.execom-swiper,
          .execom-cube-swiper, dots as the swiper's direct sibling) rely on
          this structure. */}
      <div className="m-auto w-[90%] sm:w-5/6 md:w-4/5 px-2 relative">
        <TeamCarousel
          widgetId="execom-desk"
          variant="desktop"
          slides={desktopCubeSlides}
          slidesData={desktopCardData}
          flatCube={flatCube}
          disableAutoplay={disableAutoplay}
          activeIndex={activeCube}
          onActiveChange={setActiveCube}
          paused={autoplayPaused}
          onPausedChange={setAutoplayPaused}
        />
        <TeamCarousel
          widgetId="execom-mobile"
          variant="mobile"
          slides={cubeSlides}
          slidesData={cardData}
          flatCube={flatCube}
          disableAutoplay={disableAutoplay}
          activeIndex={activeCube}
          onActiveChange={setActiveCube}
          paused={autoplayPaused}
          onPausedChange={setAutoplayPaused}
        />
      </div>
      <div className="flex justify-center mt-8">
        <Link
          to="/teams"
          className="inline-flex items-center space-x-3 bg-white text-black font-bold text-base px-8 py-3.5 rounded-xl shadow-lg hover:bg-cyan-400 hover:text-black transition-all duration-400 transform hover:scale-105"
        >
          <span>Execom Archive</span>
        </Link>
      </div>
    </section>
  );
}

export default Execom;
