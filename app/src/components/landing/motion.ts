/**
 * The landing page's motion, loaded only by components/landing/Landing.tsx after hydration (so no other
 * page pays for GSAP or Lenis). Everything here moves transform and opacity, or a custom property that
 * only feeds an opacity.
 *
 * - The draw (once, on load): the room warms up, the note drops in while its number rolls and lands, and
 *   the headline rises line by line.
 * - The theatre (scrubbed by scroll): the note turns its back to show the access list around it, then
 *   turns again with its number decoded into the handle the chain holds.
 * - Opened: the receipts slide up and the proof stamp lands, once.
 * - The finale (scrubbed): the note comes at you, fills the screen with paper as it turns, and settles
 *   with its back to you.
 *
 * When the visitor asks for less motion none of that runs: the page scrolls natively and each scene
 * swaps the stage's state with no movement (.is-still in styles/landing.css).
 */

type Cleanup = () => void;

const HEX = "0123456789abcdef";

export async function startLanding(root: HTMLElement): Promise<Cleanup> {
  const [{ gsap }, { ScrollTrigger }, { default: Lenis }] = await Promise.all([
    import("gsap"),
    import("gsap/ScrollTrigger"),
    import("lenis"),
  ]);
  gsap.registerPlugin(ScrollTrigger);

  const one = (name: string) => root.querySelector<HTMLElement>(`[data-l="${name}"]`);
  const all = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
  const cleanups: Cleanup[] = [];

  /** Every element the motion needs, found once; a page without one of them simply stays still. */
  function need<T extends Element>(el: T | null): T {
    if (el === null) throw new Error("landing: missing element");
    return el;
  }
  let found;
  try {
    const stageEl = need(one("stage"));
    const finaleEl = need(one("finale-note"));
    found = {
      stage: stageEl,
      tilt: need(one("tilt")),
      anchor: need(one("anchor")),
      glow: need(one("glow")),
      numeral: need(one("numeral")),
      cipher: need(one("cipher")),
      handle: need(one("handle")),
      theatre: need(one("theatre")),
      finale: need(one("finale")),
      finaleNote: finaleEl,
      stamp: need(one("stamp")),
      heroNote: need(stageEl.querySelector<HTMLElement>(".player-note")),
      heroCard: need(stageEl.querySelector<HTMLElement>(".player-note__card")),
      finaleCard: need(finaleEl.querySelector<HTMLElement>(".player-note__card")),
      finalePaper: need(finaleEl.querySelector<HTMLElement>(".player-note")),
    };
  } catch {
    return () => {};
  }
  const {
    stage, tilt, anchor, glow, numeral, cipher, handle, theatre, finale, finaleNote, stamp, heroNote, heroCard,
    finaleCard, finalePaper,
  } = found;

  const fullHandle = handle.dataset.full ?? handle.textContent ?? "";
  const drawn = numeral.textContent ?? "";
  let lenis: InstanceType<typeof Lenis> | null = null;

  const mm = gsap.matchMedia();
  mm.add(
    {
      motion: "(prefers-reduced-motion: no-preference)",
      wide: "(min-width: 721px)",
      tall: "(min-height: 640px)",
      hover: "(hover: hover) and (pointer: fine)",
    },
    (context) => {
      const { motion, wide, tall, hover } = context.conditions as Record<string, boolean>;

      if (!motion) {
        stillMode();
        return;
      }

      root.classList.add("is-live");
      lenis = new Lenis({ lerp: 0.1 });
      lenis.on("scroll", ScrollTrigger.update);
      const tick = (time: number) => lenis?.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);

      const draw = drawIn(hover);
      theatreScrub(wide);
      opened();
      finaleScrub(wide && tall);
      // The hero note's resting pose turns it -16 degrees (.l-tilt > .l-note in landing.css).
      const faces = [faceTracker(heroCard, heroNote, -16), faceTracker(finaleCard, finalePaper, 0)];
      for (const face of faces) gsap.ticker.add(face);

      return () => {
        draw.kill();
        for (const face of faces) gsap.ticker.remove(face);
        heroNote.dataset.open = "true";
        finalePaper.dataset.open = "false";
        gsap.ticker.remove(tick);
        lenis?.destroy();
        lenis = null;
        root.classList.remove("is-live");
        numeral.textContent = drawn;
        handle.textContent = fullHandle;
      };
    },
    root,
  );

  /**
   * Keeps a turned note's data-open on the face that looks at the viewer, so the face turned away is also
   * hidden outright (styles/brand.css), not only by backface-visibility, which some WebKit builds ignore.
   * `tiltY` is the turn the note's resting pose already adds to the card's.
   */
  function faceTracker(card: HTMLElement, note: HTMLElement, tiltY: number) {
    return () => {
      const turn = Number(gsap.getProperty(card, "rotationY")) + tiltY;
      const open = String(Math.cos((turn * Math.PI) / 180) < 0);
      if (note.dataset.open !== open) note.dataset.open = open;
    };
  }

  /** The draw: plays once when the page opens. */
  function drawIn(hover: boolean) {
    const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
    tl.from(glow, { opacity: 0, scale: 0.8, duration: 1.6 }, 0)
      .from(tilt, { y: -110, rotationX: 42, opacity: 0, duration: 1.35 }, 0.1)
      .from(all(".l-scene--hero .l-line > *"), { yPercent: 112, duration: 1.15, stagger: 0.09 }, 0.25)
      .from(all(".l-scene--hero .l-reveal"), { opacity: 0, y: 18, duration: 0.9, stagger: 0.07 }, 0.6);

    // The number rolls like a drawn lot, then lands: nobody chose it.
    let last = 0;
    const roll = { t: 0 };
    tl.to(
      roll,
      {
        t: 1,
        duration: 1.05,
        ease: "none",
        onUpdate: () => {
          const now = performance.now();
          if (now - last < 70) return;
          last = now;
          numeral.textContent = String(1 + Math.floor(Math.random() * 64));
        },
        onComplete: () => {
          numeral.textContent = drawn;
        },
      },
      0.12,
    ).from(numeral, { scale: 1.4, rotation: -12, duration: 0.7, ease: "back.out(2.4)" }, 1.17);

    if (hover) tl.eventCallback("onComplete", () => pointerTilt());
    return tl;
  }

  /** The hero note leans toward the pointer, a little, while the hero is on screen. */
  function pointerTilt() {
    const rx = gsap.quickTo(tilt, "rotationX", { duration: 0.9, ease: "power3.out" });
    const ry = gsap.quickTo(tilt, "rotationY", { duration: 0.9, ease: "power3.out" });
    const onMove = (event: PointerEvent) => {
      const nx = event.clientX / window.innerWidth - 0.5;
      const ny = event.clientY / window.innerHeight - 0.5;
      rx(-ny * 10);
      ry(nx * 14);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    cleanups.push(() => window.removeEventListener("pointermove", onMove));
  }

  /** The theatre: two turns of the note, scrubbed by the three scenes' scroll. */
  function theatreScrub(wide: boolean) {
    const seats = all(".l-seat");
    gsap.set(heroCard, { rotationY: 180 });
    const decode = { p: 0 };
    const tl = gsap.timeline({
      defaults: { ease: "power2.inOut" },
      scrollTrigger: { trigger: theatre, start: "top top", end: "bottom bottom", scrub: 0.8 },
    });
    // 1 to 2: the note turns its back. The sheet's edge passes, light runs across the paper.
    tl.to(heroCard, { rotationY: 360, duration: 1 }, 0.35)
      .to(heroNote, { "--sheen": 0.9, duration: 0.5, ease: "sine.inOut", yoyo: true, repeat: 1 }, 0.35)
      .to(anchor, { x: wide ? "-7vw" : 0, duration: 1 }, 0.35)
      .fromTo(seats, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.35, stagger: 0.07, ease: "expo.out" }, 1.05)
      // 2 to 3: the access list fades, the note turns back with its number decoded.
      .to(seats, { opacity: 0, y: -10, duration: 0.25, stagger: 0.04, ease: "power1.in" }, 1.85)
      .to(heroCard, { rotationY: 540, duration: 1 }, 2.0)
      .to(anchor, { x: wide ? "-37vw" : 0, duration: 1 }, 2.0)
      .to(heroNote, { "--sheen": 0.9, duration: 0.5, ease: "sine.inOut", yoyo: true, repeat: 1 }, 2.0)
      .set(numeral, { opacity: 0 }, 2.2)
      .set(cipher, { opacity: 1 }, 2.2)
      .fromTo(
        decode,
        { p: 0 },
        {
          p: 1,
          duration: 0.75,
          ease: "none",
          onUpdate: () => {
            const shown = Math.floor(decode.p * fullHandle.length);
            let text = fullHandle.slice(0, shown);
            for (let i = shown; i < fullHandle.length; i++) text += HEX[Math.floor(Math.random() * 16)];
            handle.textContent = text;
          },
        },
        2.5,
      )
      .to({}, { duration: 0.45 }, 3.25);

    // Each scene's words arrive once, as they come into view.
    for (const copy of all(".l-scene--sealed .l-copy, .l-scene--played .l-copy")) {
      gsap.from(copy.children, {
        opacity: 0,
        y: 32,
        duration: 0.95,
        stagger: 0.08,
        ease: "expo.out",
        scrollTrigger: { trigger: copy, start: "top 80%", once: true },
      });
    }
  }

  /** Opened: the receipts slide up and the proof stamp lands, once. */
  function opened() {
    const receipts = all(".l-receipt");
    const trigger = receipts[0]?.parentElement ?? stamp;
    gsap.from(receipts, {
      y: 70,
      opacity: 0,
      duration: 1.05,
      stagger: 0.14,
      ease: "expo.out",
      scrollTrigger: { trigger, start: "top 82%", once: true },
    });
    gsap.from(stamp, {
      scale: 1.9,
      opacity: 0,
      duration: 0.55,
      delay: 0.55,
      ease: "back.out(2.2)",
      scrollTrigger: { trigger, start: "top 70%", once: true },
    });
    gsap.from(all(".l-opened__head > *"), {
      opacity: 0,
      y: 28,
      duration: 0.9,
      stagger: 0.08,
      ease: "expo.out",
      scrollTrigger: { trigger: ".l-opened__head", start: "top 82%", once: true },
    });
  }

  /** The finale: the note comes at you, turns its back, and settles. */
  function finaleScrub(pinned: boolean) {
    gsap.set(finaleCard, { rotationY: 180 });
    if (!pinned) {
      gsap.to(finaleCard, {
        rotationY: 360,
        ease: "power2.inOut",
        scrollTrigger: { trigger: finaleNote, start: "top 85%", end: "top 30%", scrub: 0.6 },
      });
      return;
    }
    const stageEl = finaleNote.parentElement as HTMLElement;
    /** How far the note must travel to sit in the middle of the pinned stage. */
    const toCentre = () => ({
      x: stageEl.clientWidth / 2 - (finaleNote.offsetLeft + finaleNote.offsetWidth / 2),
      y: stageEl.clientHeight / 2 - (finaleNote.offsetTop + finaleNote.offsetHeight / 2),
    });
    /** How large the note must grow to cover the screen with paper. */
    const toCover = () =>
      Math.max(window.innerWidth / finaleNote.offsetWidth, window.innerHeight / (finaleNote.offsetWidth * 0.75)) * 1.12;
    const tl = gsap.timeline({
      scrollTrigger: { trigger: finale, start: "top top", end: "bottom bottom", scrub: 0.8, invalidateOnRefresh: true },
    });
    tl.to(finaleNote, { x: () => toCentre().x, y: () => toCentre().y, scale: () => toCover(), duration: 1, ease: "power2.in" }, 0.15)
      .to(finaleCard, { rotationY: 360, duration: 1.1, ease: "power2.inOut" }, 0.55)
      .to(finalePaper, { "--sheen": 0.8, duration: 0.55, ease: "sine.inOut", yoyo: true, repeat: 1 }, 0.55)
      .to(finaleNote, { x: 0, y: 0, scale: 1, duration: 1, ease: "power3.out" }, 1.3)
      .to({}, { duration: 0.35 }, 2.3);
  }

  /** Less motion: no scrubbing, no smooth scroll; each scene swaps the stage's state as it arrives. */
  function stillMode() {
    root.classList.add("is-still");
    const scenes = all('[data-l="scene"]');
    scenes.forEach((scene, index) => {
      ScrollTrigger.create({
        trigger: scene,
        start: "top 55%",
        end: "bottom 55%",
        onToggle: (self) => {
          if (self.isActive) stage.dataset.scene = String(index + 1);
        },
      });
    });
    return () => root.classList.remove("is-still");
  }

  const onFonts = () => ScrollTrigger.refresh();
  void document.fonts?.ready.then(onFonts);

  return () => {
    for (const fn of cleanups.splice(0)) fn();
    mm.revert();
    root.classList.remove("is-live", "is-still");
    delete stage.dataset.scene;
    stage.dataset.scene = "1";
  };
}
