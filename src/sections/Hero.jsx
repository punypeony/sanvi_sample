import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { flagship, flagshipPath } from '../data/products';
import ColorPicker from '../components/ColorPicker';
import { gsap, MQ, ScrollTrigger, useGSAP } from '../scroll/gsap';
import { scrollStore, setMode } from '../scroll/scrollStore';
import { TUNING } from './headlineLayout';
import {
  clearHeadline,
  isHeadlineSolved,
  markHeadlineReady,
  registerHeadline,
} from './headlineDodge';

// ---- Hero scroll tuning ----
// Once the hero is scrolled this far (0-1), the model stops being clickable
// and the scroll timeline takes over.
const HANDOFF_AT = 0.4;
// The model turns this much (radians) while the hero scrolls away.
// The next section should start from the same rotation.
export const HERO_EXIT_SPIN = 0.5;

// ---- Headline ----
// One entry per line, one span per word. The heading keeps the whole sentence
// as its aria-label and the spans are hidden from assistive tech. The DOM order
// is also the reading order; the solver moves the four words into two columns.
const HEADLINE = [
  ['Layer', 'by', 'layer,'],
  ['silence.'],
];
const HEADLINE_LABEL = HEADLINE.flat().join(' ');
// Reading order, precomputed once: each word carries the index its ref lives at.
let wordCount = 0;
const HEADLINE_LINES = HEADLINE.map((words) =>
  words.map((word) => ({ word, index: wordCount++ }))
);

// Canvas ink bounds for each word. The title's negative tracking makes the last
// glyph overflow its layout box on some words and sit inside it on others, so
// the solver measures its 16px / 40px clearances to the visible edge.
let inkCanvas = null;

function measureInk(words, boxes, title) {
  if (typeof document === 'undefined') return words.map(() => null);
  const style = getComputedStyle(title);
  inkCanvas ??= document.createElement('canvas');
  const ctx = inkCanvas.getContext('2d');
  if (!ctx) return words.map(() => null);
  if (!('letterSpacing' in ctx) && style.letterSpacing !== 'normal') return words.map(() => null);

  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`;
  ctx.font = font;
  if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing;

  return words.map((el, i) => {
    const text = el.querySelector('.hero-word-inner')?.textContent ?? '';
    if (!text) return null;
    const metrics = ctx.measureText(text);
    // If the canvas did not apply the tracking, the advance will not match the
    // pinned layout width. Fall back to the layout box rather than lie.
    if (Math.abs(metrics.width - boxes[i].width) > 1) return null;
    if (
      !Number.isFinite(metrics.actualBoundingBoxLeft) ||
      !Number.isFinite(metrics.actualBoundingBoxRight)
    ) {
      return null;
    }
    return {
      left: -metrics.actualBoundingBoxLeft,
      right: metrics.actualBoundingBoxRight,
    };
  });
}

// Not a stacking context on purpose: the title sits behind the 3D canvas
// (z 1) and the controls in front of it (z 5+). See App.css.
export default function Hero({ colorId, onColorChange }) {
  const ref = useRef(null);
  const titleRef = useRef(null);
  const wordRefs = useRef([]);
  const [revealed, setRevealed] = useState(false);

  useGSAP(
    () => {
      const hero = ref.current;

      // Driven by progress, not isActive: isActive turns false again at progress 1.
      const applyMode = (self) => setMode(self.progress > 0 ? 'scroll' : 'interactive');
      ScrollTrigger.create({
        trigger: hero,
        start: `${HANDOFF_AT * 100}% top`,
        end: 'bottom top',
        onUpdate: applyMode,
        onRefresh: applyMode,
      });

      const mm = gsap.matchMedia();
      mm.add(MQ.motion, () => {
        ScrollTrigger.create({
          trigger: hero,
          start: 'top top',
          end: 'bottom top',
          onUpdate: (self) => {
            scrollStore.rotationY = self.progress * HERO_EXIT_SPIN;
          },
        });
        // Parallax on the copy only; the buttons scroll normally.
        gsap.to('.hero-title-wrap', {
          yPercent: -18,
          opacity: 0,
          ease: 'none',
          scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true },
        });
        gsap.to('.scroll-cue', {
          opacity: 0,
          ease: 'none',
          scrollTrigger: { trigger: hero, start: 'top top', end: '20% top', scrub: true },
        });
        return () => {
          scrollStore.rotationY = 0;
        };
      });

      return () => {
        mm.revert();
        setMode('interactive');
      };
    },
    { scope: ref }
  );

  // Natural metrics: measured once, again on resize and once the webfont lands.
  // The solver never reads the DOM; it works from these numbers. Widths are
  // pinned after measuring, so the intro's tracking cannot reflow neighbours.
  useEffect(() => {
    let alive = true;
    let frame = 0;

    const measure = () => {
      if (!alive) return;
      const title = titleRef.current;
      const words = wordRefs.current.filter(Boolean);
      if (!title || !words.length) return;

      // Read the natural layout with the solver's own transforms and pins off.
      words.forEach((el) => {
        el.style.transform = '';
        el.style.width = '';
      });
      const natural = words.map((el) => el.getBoundingClientRect());
      words.forEach((el, i) => {
        el.style.width = `${natural[i].width}px`;
      });
      const boxes = words.map((el) => el.getBoundingClientRect());
      const ink = measureInk(words, boxes, title);

      registerHeadline({
        words: words.map((el, i) => ({
          el,
          innerEl: el.querySelector('.hero-word-inner'),
          introEl: el.querySelector('.hero-word-intro'),
          restLeft: boxes[i].left,
          restTop: boxes[i].top,
        })),
        metrics: {
          widths: boxes.map((box) => box.width),
          inkLefts: ink.map((bounds) => bounds?.left ?? 0),
          inkRights: ink.map((bounds, i) => bounds?.right ?? boxes[i].width),
          fontSize: parseFloat(getComputedStyle(title).fontSize) || 16,
          lineHeight: boxes[0].height,
          top: Math.min(...boxes.map((box) => box.top)),
          left: Math.min(...boxes.map((box) => box.left)),
          right: Math.max(...boxes.map((box) => box.right)),
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
    };

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('resize', schedule);
    const settle = () => {
      if (!alive) return;
      measure();
      markHeadlineReady();
    };
    if (document.fonts?.ready) {
      document.fonts.ready.then(settle).catch(settle);
    } else {
      markHeadlineReady();
    }
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      clearHeadline();
    };
  }, []);

  // Hold the headline until the words are measured AND the driver has placed
  // the first solved layout. Its initial letter states are written before the
  // reveal, so nothing is ever seen gliding into place.
  useEffect(() => {
    let alive = true;
    const started = performance.now();
    const poll = () => {
      if (!alive) return;
      if (isHeadlineSolved() || performance.now() - started > TUNING.intro.maxWaitMs) {
        setRevealed(true);
        return;
      }
      requestAnimationFrame(poll);
    };
    poll();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section
      id="top"
      ref={ref}
      className={`hero${revealed ? ' is-revealed' : ' is-intro-hidden'}`}
      aria-label="Introduction"
    >
      <div className="hero-title-wrap">
        <p className="hero-eyebrow">Over-ear · Active noise cancelling</p>
        <h1 ref={titleRef} className="hero-title" aria-label={HEADLINE_LABEL}>
          {HEADLINE_LINES.map((words, line) => (
            <span key={line} className={`hero-line hero-line--${line + 1}`} aria-hidden="true">
              {words.map(({ word, index }) => (
                <span
                  key={word}
                  className="hero-word"
                  aria-hidden="true"
                  ref={(el) => {
                    wordRefs.current[index] = el;
                  }}
                >
                  <span className="hero-word-inner">{word}</span>
                  {/* Filled with measured letter spans for the intro only. */}
                  <span className="hero-word-intro" aria-hidden="true" />
                </span>
              ))}
            </span>
          ))}
        </h1>
      </div>

      <ColorPicker value={colorId} onChange={onColorChange} />

      <div className="hero-actions">
        <Link to="/shop" className="light-button">
          Shop now
        </Link>
        <Link to={flagshipPath} className="outline-button">
          Explore {flagship.name} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>

      <a href="#featured" className="scroll-cue">
        <span>Scroll to explore</span>
        <span className="scroll-cue-line" aria-hidden="true" />
      </a>
    </section>
  );
}
