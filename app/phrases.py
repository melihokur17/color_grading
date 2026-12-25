"""Changing settings by typing: "a bit warmer, but the faces are too dark" -> recipe. No internet and no language model: it looks at word stems and says so when it does not understand."""
import re
LOW = {'warmth': -1, 'tint': -1, 'brightness': -1, 'contrast': -1, 'vibrance': -1, 'fade': 0, 'grain': 0, 'vignette': 0, 'strength': 0, 'skin': 0, 'correction': 0}; HIGH = {'strength': 1.5}
START = {**{k: 0. for k in ('warmth', 'tint', 'brightness', 'contrast', 'vibrance', 'fade', 'grain', 'vignette')}, 'strength': 1., 'skin': 1., 'correction': 1.}
SAY = {('warmth', 1): 'warmer', ('warmth', -1): 'cooler', ('tint', 1): 'pinker', ('tint', -1): 'greener', ('brightness', 1): 'brighter', ('brightness', -1): 'darker', ('contrast', 1): 'more contrast', ('contrast', -1): 'softer', ('vibrance', 1): 'more vivid', ('vibrance', -1): 'calmer colors',
       ('fade', 1): 'more faded', ('fade', -1): 'less faded', ('grain', 1): 'more grain', ('grain', -1): 'less grain', ('vignette', 1): 'darker corners', ('vignette', -1): 'brighter corners', ('strength', 1): 'stronger effect', ('strength', -1): 'weaker effect'}
HELP = 'I did not understand that. You can write things like "a bit warmer", "it is too dark" or "less effect".'
RESET_ALL, RESET_ONE, UNDO, FACES, NEXT, PRAISE, LIMIT, LIGHT_ON = 'All settings are back to the start.', 'That setting is back to the start.', 'To undo, tap the back arrow at the top.', 'Keeping the faces natural.', 'Switched to another suggestion.', 'Glad you like it. Just press Save.', 'This setting is already at its limit.', 'Light correction is on.'

def move(r, field, direction, amount):
    """Moves one setting; False if it is already at its limit."""
    old = r[field]; r[field] = round(min(HIGH.get(field, 1.), max(LOW[field], old+direction*amount*(1.3 if field in ('grain', 'vignette', 'strength') else 1.))), 3); return abs(r[field]-old) >= 1e-6
def describe(field, direction, amount): return ('a bit ' if amount < .2 else 'much ' if amount > .4 else '')+SAY[(field, 1 if direction > 0 else -1)]
def finish(r, done, at_limit, praised):
    if done: done = list(dict.fromkeys(done)); return r, 'Done: '+', '.join(done[:-1])+(' and ' if len(done) > 1 else '')+done[-1]+'.', True
    return (r, PRAISE, True) if praised else (r, LIMIT, True) if at_limit else (r, HELP, False)
def old_film(r, direction):
    for k, v in (('fade', .3), ('grain', .35), ('warmth', .12)):
        if direction > 0 or r[k] > 0: r[k] = round(min(1., max(LOW[k] if direction > 0 else 0., r[k]+direction*v)), 3)

# stem -> (field, direction)
STEMS = {'warm': ('warmth', 1), 'golden': ('warmth', 1), 'orange': ('warmth', 1), 'yellow': ('warmth', 1), 'sunn': ('warmth', 1), 'cool': ('warmth', -1), 'cold': ('warmth', -1), 'blue': ('warmth', -1), 'icy': ('warmth', -1), 'chill': ('warmth', -1),
 'pink': ('tint', 1), 'magenta': ('tint', 1), 'purpl': ('tint', 1), 'red': ('tint', 1), 'green': ('tint', -1),
 'bright': ('brightness', 1), 'light': ('brightness', 1), 'dark': ('brightness', -1), 'dim': ('brightness', -1), 'gloom': ('brightness', -1), 'overexposed': ('brightness', -1), 'blown': ('brightness', -1), 'underexposed': ('brightness', 1),
 'contrast': ('contrast', 1), 'punch': ('contrast', 1), 'crisp': ('contrast', 1), 'sharp': ('contrast', 1), 'hard': ('contrast', 1), 'harsh': ('contrast', 1), 'deep': ('contrast', 1), 'dramatic': ('contrast', 1), 'soft': ('contrast', -1), 'flat': ('contrast', -1), 'gentl': ('contrast', -1),
 'vivid': ('vibrance', 1), 'vibran': ('vibrance', 1), 'colorful': ('vibrance', 1), 'colourful': ('vibrance', 1), 'saturat': ('vibrance', 1), 'color': ('vibrance', 1), 'colour': ('vibrance', 1), 'desaturat': ('vibrance', -1), 'muted': ('vibrance', -1), 'mute': ('vibrance', -1), 'calm': ('vibrance', -1), 'garish': ('vibrance', -1), 'dull': ('vibrance', -1),
 'fade': ('fade', 1), 'fading': ('fade', 1), 'matte': ('fade', 1), 'pastel': ('fade', 1), 'haz': ('fade', 1), 'mist': ('fade', 1), 'fog': ('fade', 1), 'washed': ('fade', 1), 'dream': ('fade', 1),
 'grain': ('grain', 1), 'nois': ('grain', 1), 'vignet': ('vignette', 1), 'corner': ('vignette', 1), 'edge': ('vignette', 1),
 'strong': ('strength', 1), 'strength': ('strength', 1), 'intens': ('strength', 1), 'effect': ('strength', 1), 'filter': ('strength', 1), 'look': ('strength', 1), 'natural': ('strength', -1), 'subtl': ('strength', -1), 'weak': ('strength', -1), 'overdone': ('strength', -1), 'fake': ('strength', -1), 'unnatural': ('strength', -1), 'exaggerat': ('strength', -1), 'artificial': ('strength', -1)}
ORDER = sorted(STEMS, key=len, reverse=True)
FLAWS = {'blown', 'overexposed', 'underexposed', 'garish', 'overdone', 'fake', 'unnatural', 'exaggerat', 'artificial', 'harsh'}      # the word itself is a complaint and already points the right way
NOUNS = {'light', 'color', 'colour', 'look', 'effect', 'filter'}      # name of a setting: skipped when a more exact word stands next to it
FIELDS = {r'warmth|temperature': 'warmth', r'tint': 'tint', r'light correction': 'correction', r'bright|light': 'brightness', r'contrast': 'contrast', r'vibran|color|colour|saturation': 'vibrance', r'fade|fading': 'fade', r'grain|noise': 'grain', r'vignet|corner|edge': 'vignette', r'strength|effect|filter|look': 'strength', r'skin|face': 'skin'}
def stem(w):
    if w in ('looks', 'looking', 'looked', 'lightly', 'reduce', 'reduced', 'reduces', 'coolest', 'hardly', 'edgy') or w.startswith('normal'): return None
    return next((s for s in ORDER if (w == s if s in ('red', 'look', 'dim') else w.startswith(s))), None)
def parse(text, r):
    """(new recipe, reply, understood)"""
    r = dict(r); t = re.sub(r'\s+', ' ', re.sub(r"['’`]", '', text.lower())).strip()[:400]; done, at_limit = [], False
    NO = r'\b(no|not|dont|do not|without|remove|stop|cancel|delete|undo|get rid of|turn off|disable)\b'
    if re.search(r'\breset|start over|start again|from scratch|back to (the )?(start|beginning|default)|(undo|remove|clear) (everything|all)', t):
        one = next((f for k, f in FIELDS.items() if re.search(k, t)), None)
        if one: r[one] = START[one]; return r, RESET_ONE, True
        return {**r, **START}, RESET_ALL, True
    if re.search(r'^(please )?(undo|go back|back)( that| it| this| the last \w+)?$', t): return r, UNDO, True
    if re.search(r'(face|skin|people)\w* (\w+ ){0,2}natural|natural (\w+ )?(face|skin)|(keep|protect|dont (change|touch|spoil|ruin)) (\w+ )?(face|skin)|(face|skin)\w* (\w+ )?(alone|weird|strange|odd|wrong|bad|ruined|spoiled)', t):
        if r['skin'] >= 1: r['strength'] = max(0., round(r['strength']-.15, 3))
        r['skin'] = 1.; return r, FACES, True
    if re.search(r'black (and|&|n) white|\bb ?& ?w\b|monochrome|colorless|colourless|(without|no|remove (the )?|remove all )colou?rs?\b|back to colou?r|in colou?r again', t):
        if re.search(r'back to colou?r|in colou?r again|(\bno|not|dont|remove|without|undo)\b.{0,20}(black|monochrome|b ?& ?w)', t): r['vibrance'] = max(0., r['vibrance']); done.append('in color again')
        else: r['vibrance'] = -1.; done.append('black and white')
        t = re.sub(r'black (and|&|n) white|\bb ?& ?w\b|monochrome|colou?rless|back to colou?r|in colou?r again|(without|no|remove (the )?|remove all )colou?rs?\b|'+NO, ' ', t)
    if re.search(r'dont like|do not like|another (one|suggestion|version|option)|something else|different (one|suggestion|version)|^(next|another)$|hate', t) and not any(stem(w) for w in re.findall(r'\w+', t)): r['option'] = (int(r['option'])+1) % 3; return r, NEXT, True
    LIGHT = r'light(ing)? correction'
    if re.search(LIGHT, t):
        if re.search(NO+r'|\boff\b', t): r['correction'] = 0.; done.append('light as in the photo')
        else: r['correction'] = 1.; return r, LIGHT_ON, True
        t = re.sub(LIGHT+r'|\boff\b|'+NO, ' ', t)
    elif re.search(r'(dont (touch|change)|leave|keep) (the )?(original )?light|original light', t): r['correction'] = 0.; done.append('light as in the photo'); t = re.sub(r'(dont (touch|change)|leave|keep)? ?(the )?(original )?light(ing)?( alone| as is)?', ' ', t)
    FILM = r'(old|vintage|retro|analog\w*|classic) (film|photo|camera|movie)\w*|film look|like (a )?film|nostalgi\w*|vintage|retro|analog\w*'
    if re.search(FILM, t): y = -1 if re.search(r'\bless\b|'+NO, t) else 1; old_film(r, y); done.append('old film feel' if y > 0 else 'less old film feel'); t = re.sub(FILM+r'|\bless\b|'+NO, ' ', t)
    praised = bool(re.search(r'\b(nice|great|perfect|beautiful|love|awesome|amazing|good|lovely|excellent)\b', t)) and not re.search(r'\bnot\b|dont', t)
    for c in re.split(r'[,.;!?\n]|\b(?:but|and|then|also|plus|while)\b', t):
        ws = re.findall(r'\w+', c); found = [(w, s) for w in ws if (s := stem(w))]; has = lambda *k: any(w in k for w in ws)
        if not found: continue
        face = any(re.match(r'(face|skin|cheek)', w) for w in ws); corners = [x for x in found if x[1] in ('corner', 'edge', 'vignet')]
        exact = [x for x in found if x[1] not in NOUNS or x[0] in ('lighter', 'lighten')]; pick = corners or exact or found[:1]
        compared = any(re.search(r'(er|en|ens|ening)$', w) and w not in ('filter', 'corner', 'golden', 'green', 'never', 'after') for w, _ in found) or has('more')
        enough = 'enough' in ws; negative = bool(re.search(r'\b(not|isnt|arent|dont|no|never|without|remove|stop|delete|off|doesnt|wasnt|lose)\b', c)); less = bool(re.search(r'\b(less|reduc\w*|lower|decreas\w*|weaken|tone down|turn down|take down|cut|drop)\b', c))
        little = bool(re.search(r'\btoo little\b|\black(s|ing)?\b|\bmissing\b|\bneeds?\b', c)) or bool(enough and negative)
        excess = bool(re.search(r'\btoo\b|\bover(ly)?\b|\bexcessive', c)) and not re.search(r'too little', c); wish = bool(re.search(r'\b(make|want|should|could|can|please|add|give|let|would|id like|increase|raise|boost|more|bring)\b', c)) or compared
        state = bool(re.search(r'\b(is|are|its|looks?|looking|came|turned|became|seems?|got|feels?|has become|theyre)\b', c)) and not wish
        y = 1 if little else -1 if less or excess or negative or (state and not (enough and not negative)) else 1
        if less and negative: y = 1
        if praised and state and not excess and not negative and not less: continue
        amount = .14 if re.search(r'\b(a|little|tiny) (bit|touch|tad|little|hint)\b|\blittle\b(?! contrast)|\bslight(ly)?\b|\bsomewhat\b|\blightly\b|\ba tad\b', c) and not little else .45 if re.search(r'\b(much|lot|lots|way|very|really|far|super|extra|significantly)\b', c) and not excess and not state else .26
        for w, s in pick:
            field, d = STEMS[s]
            if s in ('corner', 'edge'):
                lift = has('brighter', 'brighten', 'lighter', 'lighten', 'light', 'bright'); dark = any(q.startswith('dark') for q in ws); d = -1 if lift else 1
                if lift and (excess or state): y = -1
                elif not lift and not dark and not (less or excess or negative): y = 1
            z = d if s in FLAWS and not (negative or less) else d*y
            if (negative or less) and field in ('grain', 'vignette', 'fade') and not little and not less and re.search(r'\b(no|remove|without|delete|off)\b', c): ok = r[field] > 0; r[field] = 0.; z = -1
            else: ok = move(r, field, z, amount)
            if face and field in ('warmth', 'tint', 'vibrance') and r['skin'] < 1: r['skin'] = 1.
            if ok: done.append(describe(field, z, amount))
            else: at_limit = True
    return finish(r, done, at_limit, praised)

if __name__ == '__main__':
    import sys
    V = {'option': 0, **START}; bad = 0
    CASES = [('a bit warmer', 'warmth+'), ('Warmer', 'warmth+'), ('too warm', 'warmth-'), ("it's too dark", 'brightness+'), ('make it darker', 'brightness-'), ('brighter', 'brightness+'), ('MUCH BRIGHTER', 'brightness+'), ('less bright', 'brightness-'), ('not bright enough', 'brightness+'), ('the faces are too orange', 'warmth-'), ('faces look too dark', 'brightness+'), ('colors are too vivid', 'vibrance-'), ('more vivid colors', 'vibrance+'),
     ('more colorful', 'vibrance+'), ('less color', 'vibrance-'), ('less effect', 'strength-'), ('the filter is too strong', 'strength-'), ('stronger', 'strength+'), ('make it black and white', 'vibrance-'), ('no black and white', ''), ('like an old film', 'fade+ grain+ warmth+'), ('vintage', 'fade+ grain+ warmth+'), ('remove the grain', ''), ('no grain', ''), ('add some grain', 'grain+'), ('darken the corners', 'vignette+'), ('dark corners', 'vignette+'), ('a bit softer', 'contrast-'), ('more contrast', 'contrast+'), ('lower the contrast', 'contrast-'), ('too much contrast', 'contrast-'),
     ('cooler but brighter', 'warmth- brightness+'), ('it is too green', 'tint+'), ('a little pink', 'tint+'), ('reset', ''), ('reset the grain', ''), ('start over', ''), ("I don't like it", 'option+'), ('another suggestion', 'option+'), ("what's the weather like", '?'), ('hello', '?'), ('asdf', '?'), ('more natural', 'strength-'), ('it looks fake', 'strength-'), ('overdone', 'strength-'), ('the sky is blown out', 'brightness-'), ('less blue', 'warmth+'), ('too blue', 'warmth+'), ('faded', 'fade+'), ('more matte', 'fade+'), ('pastel colors', 'fade+'),
     ('keep faces natural', 'strength-'), ("don't touch the skin", 'strength-'), ('the faces look weird', 'strength-'), ("don't touch the light", 'correction-'), ('turn off light correction', 'correction-'), ('turn on light correction', ''), ('looks great', ''), ('perfect', ''), ('undo', ''), ('it came out dark', 'brightness+'), ('it looks cold', 'warmth+'), ('it looks flat', 'contrast+'), ('needs more light', 'brightness+'), ('not enough contrast', 'contrast+'), ("don't make it darker", 'brightness+'), ('warmer and more contrast', 'warmth+ contrast+'), ('lighter', 'brightness+'), ('more light', 'brightness+'), ('reduce the colors', 'vibrance-'), ('very warm', 'warmth+'),
     ('I want it much warmer', 'warmth+'), ('slightly darker', 'brightness-'), ('make the look stronger', 'strength+'), ('more dramatic', 'contrast+'), ('not so warm', 'warmth-'), ('less yellow please', 'warmth-'), ('dreamy', 'fade+'), ('the corners are too dark', ''), ('brighten the corners', '')]
    for m, want in CASES:
        y, s, a = parse(m, V); f = ' '.join(k+('+' if y[k] > V[k] else '-') for k in V if y[k] != V[k]); ok = (want == '?' and not a) or (want != '?' and a and all(b in f for b in want.split()) and (len(f.split()) == len(want.split()) or 'film' in m)); bad += not ok
        if not ok or '-v' in sys.argv: print('  ' if ok else 'X ', f'{m:32s} {f:34s} {s}')
    print('failed', bad, '/', len(CASES)); sys.exit(bad > 0)
