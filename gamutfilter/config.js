// Settings and tiny shared helpers of the filter tool (gamutfilter.html). Everything of the filter tool lives under PM.gf; nothing
// here touches the mixing tool's objects. Settings are read when a build/filter starts, so tests may override them per call.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  gf.config = {
    // --- the gamut table (see PLAN.md F2) ---
    voxel: 0.01,             // voxel size in the metric's search space (Oklab units); 0.005 is finer, 4x the samples
    randomSamples: 700000,   // random mixes on top of the skeleton of all faces of the weight simplex
    seed: 20240601,          // the sampling is deterministic for a seed
    metric: 'oklab',         // name in PM.gf.metrics
    sliceMs: 25,             // longest stretch of work before the page gets control back (build and filtering)
    differDE: 0.012,         // a pixel whose output is farther than this (Oklab) from the ORIGINAL pixel counts as "differs visibly" in the stats
    // --- the brightness fit (PLAN.md F12) ---
    toneMode: 'stretch',      // 'none' | 'compress' | 'stretch'
    toneRange: 'effective',   // the paints' range the fit aims at: 'effective' (the lightness where a slice has room for hue/chroma) or 'darkest' (the very darkest/lightest colour)
    toneEffectiveShare: 0.05, // 'effective': a slice counts once its footprint is this share of the widest slice's
    toneKnee: 0.3,            // 'compress': where the squeeze stops, as a share of the paints' range from each end
    tonePercentile: 0.5,      // the image's range is its 0.5% .. 99.5% lightness percentiles, so a few stray pixels do not set it
    toneMinSpan: 0.05,        // 'stretch' leaves an image alone whose range is narrower than this (it would only amplify noise)
    analysisPixels: 250000,   // the image is measured on a regular grid of about this many pixels
    // --- chromatic matching with linear mixing (PLAN.md F19, chroma.js): the defaults are the settings the user found best on the example ---
    chromaStrength: 5.3,      // 0 = nearest mixture only .. 10
    chromaClusters: 4,        // representative colours (1-64)
    chromaProtect: false,     // protect hues (weights hue turns, makes a growing chromatic gap cheap)
    // --- the input image (see PLAN.md F3b) ---
    maxWidth: 2000,
    maxHeight: 2000,
    maxSourcePixels: 100000000, // a bigger picture is refused instead of decoded
    downsampleLinear: true,  // average in linear light (correct colour mean); false = average the sRGB numbers like most image tools
    // --- the page ---
    primaryCount: 3,
    defaultPicks: ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'], // by name; missing ones are replaced by the first unused colours
    defaultBlack: true,
    wheelSpace: 'paint',     // the wheel: 'paint' (centre grey, like mixing paint) or 'hsb' (centre white, like mixing light)
    wheelGrayL: 0.6,         // 'paint': Oklab lightness of the grey in the centre
    wheelSize: 300,          // diameter in CSS pixels
    hitRadiusMouse: 12,      // a press this close (CSS px) to a selected dot picks it up
    hitRadiusTouch: 22,      // the same for a finger or a pen
    wheelDim: 0.65,          // how far toward the background the part outside the triangle is faded (0 = not at all, 1 = invisible)
  };

  gf.util = {
    now() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); },
    yieldNow() { return new Promise((resolve) => setTimeout(resolve, 0)); },
    // mulberry32: small seeded generator, () => [0, 1)
    seeded(seed) {
      let a = seed >>> 0;
      return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },
  };
})();
