import { useRef, useState } from 'react';
import { gsap, MQ, useGSAP } from '../scroll/gsap';
import RevealText from './RevealText';

// ---- Cards ----
// Three details, in the order the reference shows them. `tint` picks one of
// the three washes the card carries; it is a tint, not a fill, so the glass
// stays black and the section keeps the site palette.
const CARDS = [
  {
    id: 'comfort',
    index: '01',
    label: 'Comfort',
    title: 'A soft place to land.',
    text: 'Slow-recovery foam gives under the first press and still holds an hour later. The clamp is set light enough to forget you have them on.',
    detail: '248 g · 3.2 N clamp force · replaceable cushions',
    tint: 'cool',
    Icon: ComfortIcon,
  },
  {
    id: 'sound',
    index: '02',
    label: 'Sound',
    title: 'In your own world.',
    text: 'Warm at the bottom, honest through the middle. Voices stay forward and the room drops away without the track going thin.',
    detail: '40 mm drivers · −28 dB at 250 Hz · adaptive isolation',
    tint: 'warm',
    Icon: SoundIcon,
  },
  {
    id: 'battery',
    index: '03',
    label: 'Battery',
    title: 'Keep the feeling going.',
    text: 'Forty hours on a charge, and ten more after ten minutes on the cable. Enough for the flight out and the way back.',
    detail: '40 h playback · 10 min quick charge · USB-C',
    tint: 'lilac',
    Icon: BatteryIcon,
  },
];

// Stroke-only icons. Every part carries a class: the idle motion lives in
// App.css so it can stop dead under prefers-reduced-motion, and the open state
// only has to change a few of those classes.
function ComfortIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      <rect
        className="tuned-ico-cushion"
        x="6.5"
        y="14"
        width="21"
        height="20"
        rx="10"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect
        className="tuned-ico-cushion tuned-ico-cushion-b"
        x="20.5"
        y="14"
        width="21"
        height="20"
        rx="10"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

const BARS = [8, 15, 22, 28, 22, 15, 8];

function SoundIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      {BARS.map((height, i) => {
        const x = 9 + i * 5;
        return (
          <line
            key={x}
            className="tuned-ico-bar"
            style={{ '--i': i }}
            x1={x}
            y1={24 - height / 2}
            x2={x}
            y2={24 + height / 2}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

function BatteryIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      <rect
        className="tuned-ico-case"
        x="4.5"
        y="16.5"
        width="26"
        height="15"
        rx="4.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect className="tuned-ico-fill" x="7.5" y="19.5" width="20" height="9" rx="2.5" fill="currentColor" />
      <line
        className="tuned-ico-tip"
        x1="34"
        y1="21.5"
        x2="34"
        y2="26.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        className="tuned-ico-spark"
        d="M42 15.5l1.3 3.9 3.9 1.3-3.9 1.3-1.3 3.9-1.3-3.9-3.9-1.3 3.9-1.3z"
        fill="currentColor"
      />
    </svg>
  );
}

const ARROWS = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];

// About: the three things the tuning is actually for. Cards respond to the
// pointer, to a click (which pins one open), and to the arrow keys; the extra
// detail only exists once a card is open. The icons carry the pointer a little
// way, so the row feels alive before anything is clicked.
export default function Tuned() {
  const root = useRef(null);
  // `pinned` survives the pointer leaving; `hovered` is the transient preview.
  const [pinned, setPinned] = useState(null);
  const [hovered, setHovered] = useState(null);
  // A pointer preview wins over the pinned card, so moving across the row while
  // one is open still shows what the next one holds.
  const shown = hovered ?? pinned;

  useGSAP(
    () => {
      const section = root.current;
      const cards = gsap.utils.toArray('.tuned-card', section);
      const icons = gsap.utils.toArray('.tuned-card-icon', section);
      // Only the parts that carry no transform of their own: the card lifts on
      // hover and the icon leans with the pointer, so GSAP must not leave an
      // inline transform on either of them.
      const bits = gsap.utils.toArray('.tuned-card-index, .tuned-card-title, .tuned-card-text', section);
      if (!cards.length) return undefined;

      const mm = gsap.matchMedia();
      // Reduced motion still gets an entrance, just a fade with no travel.
      mm.add(MQ.reduce, () => {
        gsap.fromTo(cards, { opacity: 0 }, { opacity: 1, duration: 0.6, stagger: 0.1, ease: 'power1.out' });
      });
      mm.add(MQ.motion, () => {
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: section,
            start: 'top 78%',
            toggleActions: 'play none none reverse',
          },
        });
        tl.fromTo(cards, { opacity: 0 }, { opacity: 1, duration: 0.7, ease: 'power2.out', stagger: 0.12 })
          .fromTo(icons, { opacity: 0 }, { opacity: 1, duration: 0.5, stagger: 0.1 }, '-=0.7')
          .fromTo(
            bits,
            { opacity: 0, y: 14 },
            { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out', stagger: 0.04 },
            '-=0.7'
          );
      });
      return () => mm.revert();
    },
    { scope: root }
  );

  // Arrow keys walk the row the way a set of tabs would. They move focus only;
  // opening stays an explicit click or Enter, so nothing opens by accident.
  const onKeyDown = (event) => {
    if (!ARROWS.includes(event.key)) return;
    const buttons = [...root.current.querySelectorAll('.tuned-card-button')];
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const last = buttons.length - 1;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : event.key === 'ArrowRight'
            ? (current + 1) % buttons.length
            : (current - 1 + buttons.length) % buttons.length;
    buttons[next].focus();
  };

  // The icon leans toward the pointer: two numbers on the card, read by CSS.
  const setTilt = (event) => {
    if (event.pointerType !== 'mouse') return;
    const card = event.currentTarget.closest('.tuned-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    card.style.setProperty('--tx', ((event.clientX - rect.left) / rect.width - 0.5).toFixed(3));
    card.style.setProperty('--ty', ((event.clientY - rect.top) / rect.height - 0.5).toFixed(3));
  };

  const clearTilt = (event) => {
    const card = event.currentTarget.closest('.tuned-card');
    if (!card) return;
    card.style.removeProperty('--tx');
    card.style.removeProperty('--ty');
  };

  return (
    <section id="tuned" ref={root} className="section tuned" aria-labelledby="tuned-title">
      <div className="tuned-head">
        <RevealText as="p" className="route-kicker">
          02 / Thoughtfully tuned
        </RevealText>
        <h2 id="tuned-title" className="tuned-title">
          <RevealText as="span" className="tuned-title-line">
            Little things.
          </RevealText>
          <RevealText as="span" className="tuned-title-line tuned-title-muted" delay={0.1}>
            Big feeling.
          </RevealText>
        </h2>
        <RevealText as="p" className="tuned-lead">
          Three details you notice on the first day, and keep noticing on the hundredth.
        </RevealText>
      </div>

      <ul className="tuned-grid" onKeyDown={onKeyDown}>
        {CARDS.map((card) => {
          const Icon = card.Icon;
          const open = pinned === card.id;
          const lit = shown === card.id;
          return (
            <li
              key={card.id}
              className={`tuned-card${lit ? ' is-lit' : ''}${open ? ' is-open' : ''}`}
              data-tint={card.tint}
            >
              <button
                type="button"
                className="tuned-card-button"
                aria-expanded={open}
                aria-controls={`tuned-more-${card.id}`}
                onClick={() => setPinned((current) => (current === card.id ? null : card.id))}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') setHovered(card.id);
                }}
                onPointerMove={setTilt}
                onPointerLeave={(event) => {
                  if (event.pointerType === 'mouse') setHovered(null);
                  clearTilt(event);
                }}
                onFocus={() => setHovered(card.id)}
                onBlur={() => setHovered(null)}
              >
                <span className="tuned-card-index">
                  {card.index} / {card.label}
                </span>
                <span className="tuned-card-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span className="tuned-card-title">{card.title}</span>
                <span className="tuned-card-text">{card.text}</span>
              </button>
              <div
                className="tuned-card-more"
                id={`tuned-more-${card.id}`}
                aria-hidden={open ? undefined : 'true'}
              >
                <div className="tuned-card-more-inner">
                  <p>{card.detail}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
