import { isVideo } from './util.js';

export const DEFAULT = Object.freeze({
  option: 0, strength: 1, correction: 1, warmth: 0, tint: 0, brightness: 0, contrast: 0, vibrance: 0, fade: 0, skin: 1, grain: 0, vignette: 0,
});

// These are only used while drawing, they do not change the LUT. For a video the light correction is inside the LUT.
const DRAW_ONLY = new Set(isVideo ? ['grain', 'vignette'] : ['correction', 'grain', 'vignette']);
const LUT_FIELDS = Object.keys(DEFAULT).filter((a) => !DRAW_ONLY.has(a));

export const lutKey = (photo, look, recipe) => [photo, look, ...LUT_FIELDS.map((a) => +(+recipe[a]).toFixed(4))].join('|');
export const same = (a, b) => Object.keys(DEFAULT).every((k) => Math.abs(a[k] - b[k]) < 1e-4);

const twoWay = (minus, plus) => (v) => {
  const b = Math.abs(v);
  if (b < 0.02) return 'As is';
  const word = v < 0 ? minus : plus;
  return b < 0.35 ? `Slightly ${word}` : b < 0.75 ? word[0].toUpperCase() + word.slice(1) : `Very ${word}`;
};
const oneWay = (none, full) => (v) => (v < 0.02 ? none : v < 0.35 ? 'Low' : v < 0.7 ? 'Medium' : v < 0.98 ? 'High' : full);

export const STRENGTH = {
  field: 'strength', name: 'Strength', min: 0, max: 1.5, fill: 0,
  describe: (v) => (v < 0.02 ? 'Off' : v < 0.4 ? 'Very light' : v < 0.85 ? 'Light' : v <= 1.1 ? 'Normal' : v < 1.35 ? 'Strong' : 'Very strong'),
};

/** fill: the value where the bright line of the slider begins. */
export const FINE_SETTINGS = [
  { field: 'warmth', name: 'Warmth', ends: ['Cool', 'Warm'], describe: twoWay('cool', 'warm') },
  { field: 'tint', name: 'Tint', ends: ['Green', 'Pink'], describe: twoWay('green', 'pink') },
  { field: 'brightness', name: 'Brightness', ends: ['Dark', 'Bright'], describe: twoWay('dark', 'bright') },
  { field: 'contrast', name: 'Contrast', ends: ['Soft', 'Hard'], describe: twoWay('soft', 'hard') },
  { field: 'vibrance', name: 'Vibrance', ends: ['Muted', 'Vivid'], describe: twoWay('muted', 'vivid') },
  { field: 'fade', name: 'Fade', describe: oneWay('None', 'High') },
  { field: 'skin', name: 'Skin protection', describe: oneWay('Off', 'Full') },
  { field: 'correction', name: 'Light correction', describe: oneWay('Off', 'Full') },
  { field: 'grain', name: 'Film grain', describe: oneWay('None', 'High') },
  { field: 'vignette', name: 'Dark corners', describe: oneWay('None', 'High') },
].map((a) => ({ min: a.ends ? -1 : 0, max: 1, fill: 0, ...a }));

/** Every press adds one step. The first six show their level: Warmer and Cooler are the two ends of the same setting. */
export const QUICK_REQUESTS = [
  { text: 'Warmer', field: 'warmth', direction: 1 }, { text: 'Cooler', field: 'warmth', direction: -1 },
  { text: 'Brighter', field: 'brightness', direction: 1 }, { text: 'Darker', field: 'brightness', direction: -1 },
  { text: 'More vivid', field: 'vibrance', direction: 1 }, { text: 'More faded', field: 'fade', direction: 1 },
  { text: 'Keep faces natural' },
];
export const LEVELS = 4;
const STEP = 0.26; // one press, the same as the normal amount in app/phrases.py
/** How many presses a value is worth: 0 is untouched, LEVELS only at the limit. */
export const levelOf = (v) => (v < 0.02 ? 0 : v > 0.98 ? LEVELS : Math.min(LEVELS - 1, Math.max(1, Math.round(v / STEP))));
