/** Changing settings by typing: "a bit warmer, but the faces are too dark". Same rules as app/phrases.py. */
const LOW = { warmth: -1, tint: -1, brightness: -1, contrast: -1, vibrance: -1, fade: 0, grain: 0, vignette: 0, strength: 0, skin: 0, correction: 0 };
const START = { warmth: 0, tint: 0, brightness: 0, contrast: 0, vibrance: 0, fade: 0, grain: 0, vignette: 0, strength: 1, skin: 1, correction: 1 };
const SAY = {
  warmth: ['warmer', 'cooler'], tint: ['pinker', 'greener'], brightness: ['brighter', 'darker'], contrast: ['more contrast', 'softer'], vibrance: ['more vivid', 'calmer colors'],
  fade: ['more faded', 'less faded'], grain: ['more grain', 'less grain'], vignette: ['darker corners', 'brighter corners'], strength: ['stronger effect', 'weaker effect'],
};
const HELP = 'I did not understand that. You can write things like "a bit warmer", "it is too dark" or "less effect".';
const round = (x) => Math.round(x * 1000) / 1000;

/** Moves one setting; false if it is already at its limit. */
function move(r, field, direction, amount) {
  const old = r[field];
  r[field] = round(Math.min(field === 'strength' ? 1.5 : 1, Math.max(LOW[field], old + direction * amount * (['grain', 'vignette', 'strength'].includes(field) ? 1.3 : 1))));
  return Math.abs(r[field] - old) >= 1e-6;
}
const describe = (field, direction, amount) => (amount < .2 ? 'a bit ' : amount > .4 ? 'much ' : '') + SAY[field][direction > 0 ? 0 : 1];
function finish(r, done, atLimit, praised) {
  if (done.length) { const d = [...new Set(done)]; return [r, `Done: ${d.length > 1 ? `${d.slice(0, -1).join(', ')} and ` : ''}${d.at(-1)}.`, true]; }
  if (praised) return [r, 'Glad you like it. Just press Save.', true];
  return atLimit ? [r, 'This setting is already at its limit.', true] : [r, HELP, false];
}
function oldFilm(r, direction) {
  for (const [k, v] of [['fade', .3], ['grain', .35], ['warmth', .12]]) if (direction > 0 || r[k] > 0) r[k] = round(Math.min(1, Math.max(direction > 0 ? LOW[k] : 0, r[k] + direction * v)));
}

const words = (field, direction, list) => list.split(' ').map((w) => [w, [field, direction]]);
const STEMS = Object.fromEntries([
  ...words('warmth', 1, 'warm golden orange yellow sunn'), ...words('warmth', -1, 'cool cold blue icy chill'),
  ...words('tint', 1, 'pink magenta purpl red'), ...words('tint', -1, 'green'),
  ...words('brightness', 1, 'bright light underexposed'), ...words('brightness', -1, 'dark dim gloom overexposed blown'),
  ...words('contrast', 1, 'contrast punch crisp sharp hard harsh deep dramatic'), ...words('contrast', -1, 'soft flat gentl'),
  ...words('vibrance', 1, 'vivid vibran colorful colourful saturat color colour'), ...words('vibrance', -1, 'desaturat muted mute calm garish dull'),
  ...words('fade', 1, 'fade fading matte pastel haz mist fog washed dream'), ...words('grain', 1, 'grain nois'), ...words('vignette', 1, 'vignet corner edge'),
  ...words('strength', 1, 'strong strength intens effect filter look'), ...words('strength', -1, 'natural subtl weak overdone fake unnatural exaggerat artificial'),
]);
const ORDER = Object.keys(STEMS).sort((a, b) => b.length - a.length);
const FLAWS = new Set(['blown', 'overexposed', 'underexposed', 'garish', 'overdone', 'fake', 'unnatural', 'exaggerat', 'artificial', 'harsh']); // the word itself is a complaint and already points the right way
const NOUNS = new Set(['light', 'color', 'colour', 'look', 'effect', 'filter']); // name of a setting: skipped when a more exact word stands next to it
const FIELDS = [[/warmth|temperature/, 'warmth'], [/tint/, 'tint'], [/light correction/, 'correction'], [/bright|light/, 'brightness'], [/contrast/, 'contrast'], [/vibran|color|colour|saturation/, 'vibrance'], [/fade|fading/, 'fade'], [/grain|noise/, 'grain'], [/vignet|corner|edge/, 'vignette'], [/strength|effect|filter|look/, 'strength'], [/skin|face/, 'skin']];
const NOT_STEMS = new Set(['looks', 'looking', 'looked', 'lightly', 'reduce', 'reduced', 'reduces', 'coolest', 'hardly', 'edgy']);
const stem = (w) => (NOT_STEMS.has(w) || w.startsWith('normal') ? undefined : ORDER.find((s) => (['red', 'look', 'dim'].includes(s) ? w === s : w.startsWith(s))));
const wordsOf = (t) => t.match(/\w+/g) ?? [];

const NO = String.raw`\b(no|not|dont|do not|without|remove|stop|cancel|delete|undo|get rid of|turn off|disable)\b`;
const MONO = String.raw`black (and|&|n) white|\bb ?& ?w\b|monochrome`;
const LIGHT = 'light(ing)? correction';
const FILM = String.raw`(old|vintage|retro|analog\w*|classic) (film|photo|camera|movie)\w*|film look|like (a )?film|nostalgi\w*|vintage|retro|analog\w*`;
const has = (pattern, t) => new RegExp(pattern).test(t), without = (pattern, t) => t.replace(new RegExp(pattern, 'g'), ' ');

/** [new recipe, reply, understood] */
export function parse(text, recipe) {
  const r = { ...recipe }, done = []; let atLimit = false;
  let t = text.toLowerCase().replace(/["'’`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (/\breset|start over|start again|from scratch|back to (the )?(start|beginning|default)|(undo|remove|clear) (everything|all)/.test(t)) {
    const one = FIELDS.find(([k]) => k.test(t))?.[1];
    if (one) { r[one] = START[one]; return [r, 'That setting is back to the start.', true]; }
    return [{ ...r, ...START }, 'All settings are back to the start.', true];
  }
  if (/^(please )?(undo|go back|back)( that| it| this| the last \w+)?$/.test(t)) return [r, 'To undo, tap the back arrow at the top.', true];
  if (/(face|skin|people)\w* (\w+ ){0,2}natural|natural (\w+ )?(face|skin)|(keep|protect|dont (change|touch|spoil|ruin)) (\w+ )?(face|skin)|(face|skin)\w* (\w+ )?(alone|weird|strange|odd|wrong|bad|ruined|spoiled)/.test(t)) {
    if (r.skin >= 1) r.strength = Math.max(0, round(r.strength - .15));
    r.skin = 1; return [r, 'Keeping the faces natural.', true];
  }
  if (has(MONO + String.raw`|colorless|colourless|(without|no|remove (the )?|remove all )colou?rs?\b|back to colou?r|in colou?r again`, t)) {
    if (/back to colou?r|in colou?r again|(\bno|not|dont|remove|without|undo)\b.{0,20}(black|monochrome|b ?& ?w)/.test(t)) { r.vibrance = Math.max(0, r.vibrance); done.push('in color again'); } else { r.vibrance = -1; done.push('black and white'); }
    t = without(MONO + String.raw`|colou?rless|back to colou?r|in colou?r again|(without|no|remove (the )?|remove all )colou?rs?\b|` + NO, t);
  }
  if (/dont like|do not like|another (one|suggestion|version|option)|something else|different (one|suggestion|version)|^(next|another)$|hate/.test(t) && !wordsOf(t).some(stem)) { r.option = (Math.trunc(r.option) + 1) % 3; return [r, 'Switched to another suggestion.', true]; }
  if (has(LIGHT, t)) {
    if (has(NO + String.raw`|\boff\b`, t)) { r.correction = 0; done.push('light as in the photo'); } else { r.correction = 1; return [r, 'Light correction is on.', true]; }
    t = without(LIGHT + String.raw`|\boff\b|` + NO, t);
  } else if (/(dont (touch|change)|leave|keep) (the )?(original )?light|original light/.test(t)) { r.correction = 0; done.push('light as in the photo'); t = without('(dont (touch|change)|leave|keep)? ?(the )?(original )?light(ing)?( alone| as is)?', t); }
  if (has(FILM, t)) { const y = has(String.raw`\bless\b|` + NO, t) ? -1 : 1; oldFilm(r, y); done.push(y > 0 ? 'old film feel' : 'less old film feel'); t = without(FILM + String.raw`|\bless\b|` + NO, t); }
  const praised = /\b(nice|great|perfect|beautiful|love|awesome|amazing|good|lovely|excellent)\b/.test(t) && !/\bnot\b|dont/.test(t);
  for (const c of t.split(/[,.;!?\n]|\b(?:but|and|then|also|plus|while)\b/)) {
    const ws = wordsOf(c), found = ws.map((w) => [w, stem(w)]).filter(([, s]) => s), any = (...k) => ws.some((w) => k.includes(w));
    if (!found.length) continue;
    const face = ws.some((w) => /^(face|skin|cheek)/.test(w)), corners = found.filter(([, s]) => ['corner', 'edge', 'vignet'].includes(s)), exact = found.filter(([w, s]) => !NOUNS.has(s) || ['lighter', 'lighten'].includes(w));
    const pick = corners.length ? corners : exact.length ? exact : found.slice(0, 1);
    const compared = found.some(([w]) => /(er|en|ens|ening)$/.test(w) && !['filter', 'corner', 'golden', 'green', 'never', 'after'].includes(w)) || any('more');
    const enough = ws.includes('enough'), negative = /\b(not|isnt|arent|dont|no|never|without|remove|stop|delete|off|doesnt|wasnt|lose)\b/.test(c), less = /\b(less|reduc\w*|lower|decreas\w*|weaken|tone down|turn down|take down|cut|drop)\b/.test(c);
    const little = /\btoo little\b|\black(s|ing)?\b|\bmissing\b|\bneeds?\b/.test(c) || (enough && negative);
    const excess = /\btoo\b|\bover(ly)?\b|\bexcessive/.test(c) && !/too little/.test(c), wish = /\b(make|want|should|could|can|please|add|give|let|would|id like|increase|raise|boost|more|bring)\b/.test(c) || compared;
    const state = /\b(is|are|its|looks?|looking|came|turned|became|seems?|got|feels?|has become|theyre)\b/.test(c) && !wish;
    let y = little ? 1 : less || excess || negative || (state && !(enough && !negative)) ? -1 : 1; if (less && negative) y = 1;
    if (praised && state && !excess && !negative && !less) continue;
    const amount = /\b(a|little|tiny) (bit|touch|tad|little|hint)\b|\blittle\b(?! contrast)|\bslight(ly)?\b|\bsomewhat\b|\blightly\b|\ba tad\b/.test(c) && !little ? .14 : /\b(much|lot|lots|way|very|really|far|super|extra|significantly)\b/.test(c) && !excess && !state ? .45 : .26;
    for (const [, s] of pick) {
      let [field, d] = STEMS[s], ok;
      if (s === 'corner' || s === 'edge') {
        const up = any('brighter', 'brighten', 'lighter', 'lighten', 'light', 'bright'), dark = ws.some((q) => q.startsWith('dark')); d = up ? -1 : 1;
        if (up && (excess || state)) y = -1; else if (!up && !dark && !(less || excess || negative)) y = 1;
      }
      let z = FLAWS.has(s) && !(negative || less) ? d : d * y;
      if ((negative || less) && ['grain', 'vignette', 'fade'].includes(field) && !little && !less && /\b(no|remove|without|delete|off)\b/.test(c)) { ok = r[field] > 0; r[field] = 0; z = -1; } else ok = move(r, field, z, amount);
      if (face && ['warmth', 'tint', 'vibrance'].includes(field) && r.skin < 1) r.skin = 1;
      if (ok) done.push(describe(field, z, amount)); else atLimit = true;
    }
  }
  return finish(r, done, atLimit, praised);
}
