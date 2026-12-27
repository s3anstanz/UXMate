/**
 * Reads how the current screen looks: its colors, text, corners, spacing and components, each with how often it shows.
 * It runs inside the page and takes no words from it.
 * With `each`, every component is one of its own, with an id that it keeps for as long as the page is open. Without it, those that look the same and are written the same are one.
 * A label is one at any height then, since an idea can change its height.
 */
export const PAGE_STYLES = each => {
  const ids = each && (window.__uxmateIds ??= new WeakMap()), idOf = el => { if (!ids.has(el)) ids.set(el, window.__uxmateNext = (window.__uxmateNext ?? 0) + 1); return ids.get(el); };
  const values = new Map(), components = new Map(), colors = new Map();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  /** Any CSS color as #rrggbb, or #rrggbbaa when it is see-through. Nothing when it cannot be seen. */
  const hex = color => {
    if (colors.has(color)) return colors.get(color);
    let rgba = /^rgba?\([\d., ]+\)$/.test(color) ? color.match(/[\d.]+/g).map(Number) : null;
    if (!rgba) {
      // Reading back a faint color loses most of it, so it is drawn solid and its strength is put back after.
      const [, faint] = color.match(/\/\s*([\d.]+%?|none)\s*\)$/) ?? [];
      pen.clearRect(0, 0, 1, 1); pen.fillStyle = faint ? color.replace(/\s*\/[^/]*$/, ')') : color; pen.fillRect(0, 0, 1, 1);
      rgba = [...pen.getImageData(0, 0, 1, 1).data];
      rgba[3] = faint ? (parseFloat(faint) || 0) / (faint.endsWith('%') ? 100 : 1) : rgba[3] / 255;
    }
    const [r, g, b, a = 1] = rgba, two = n => Math.round(n).toString(16).padStart(2, '0'), alpha = two(a * 255);
    const out = alpha === '00' ? undefined : `#${two(r)}${two(g)}${two(b)}${alpha === 'ff' ? '' : alpha}`;
    colors.set(color, out);
    return out;
  };
  /** Frameworks fill unused shadow slots with invisible ones, so only the layers that show are kept. */
  const shadowsOf = all => all === 'none' ? [] : all.split(/,\s*(?![^(]*\))/)
    .filter(layer => hex(layer.replace(/\s+-?[\d.]+px.*$/, '')) && (layer.match(/-?[\d.]+px/g) ?? []).some(n => parseFloat(n)));
  const isRing = layer => { const [x, y, , spread] = layer.match(/-?[\d.]+px/g).map(parseFloat); return !x && !y && spread > 0; };
  const px = v => Math.round(parseFloat(v) * 10) / 10;
  const count = (kind, value, inline) => {
    if (value === undefined || value === '') return;
    const key = `${kind} ${value}`, seen = values.get(key) ?? { kind, value: String(value), n: 0 };
    seen.n++;
    // A color set on the element itself often belongs to the content, such as a person's avatar.
    if (inline) seen.inline = (seen.inline ?? 0) + 1;
    values.set(key, seen);
  };
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'], CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
  const TYPED = 'input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=hidden],[type=submit],[type=button],[type=reset],[type=image]),select,textarea';
  const PRESSED = 'button,[role=button],input[type=submit],input[type=button],input[type=reset]';

  // A form with a field named "children" would answer with that field instead.
  const childrenOf = Object.getOwnPropertyDescriptor(Element.prototype, 'children').get;
  const shows = el => { const r = el.getBoundingClientRect(); return r.width >= 2 && r.height >= 2 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
  const ownText = el => [...el.childNodes].map(n => n.nodeType === 3 ? n.textContent : n.nodeName === 'SLOT' ? n.assignedNodes({ flatten: true }).map(a => a.textContent).join('') : '').join('');
  const ownWords = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
  /** Whether an element holds words to read. A tick, an emoji and the letters an icon font turns into a picture are icons. */
  const reads = el => !(el instanceof SVGElement) && /[\p{L}\p{N}]/u.test(ownText(el)) && shows(el) && parseFloat(getComputedStyle(el).fontSize) > 0 && !/icon|symbol/i.test(getComputedStyle(el).fontFamily.split(',')[0]);
  const within = el => [el, ...el.querySelectorAll('*')];
  /** Whether something between an element and the button or link it is in, itself included, says `test`. What is around the button, such as a page hidden behind a dialog, says nothing. */
  const between = (el, top, test) => { for (let x = el; x && x !== top; x = x.parentElement) if (test(x)) return true; return false; };
  const quiet = x => x.getAttribute('aria-hidden') === 'true';
  /** What holds the words of a button: often something inside it. A badge or an avatar in it has a background of its own, and does not count. */
  const wordsIn = el => within(el).find(e => reads(e) && !between(e, el, x => quiet(x) || hex(getComputedStyle(x).backgroundColor)));
  /** Whether a link is a whole card: things with words, or pictures, under each other. A word beside or below an icon is still a button. */
  const isStack = el => {
    const parts = [...childrenOf.call(el)].filter(c => !['absolute', 'fixed'].includes(getComputedStyle(c).position));
    const boxes = parts.filter(c => within(c).some(e => reads(e) && !between(e, el, quiet) || e.matches('img,video,canvas') && shows(e) && e.getBoundingClientRect().height >= 48)).map(c => c.getBoundingClientRect());
    return boxes.some(a => boxes.some(b => b.top >= a.bottom)) || parts.some(isStack);
  };

  const read = el => {
    const root = el === document.documentElement || el === document.body;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    const right = Math.max(innerWidth, document.documentElement.scrollWidth);
    if (!root && (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom + scrollY <= 0 || r.left >= right || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return;
    const style = el.getAttribute('style') ?? '';
    const own = new Set([...style.matchAll(/--[\w-]+(?=\s*:)/g)].map(([name]) => s.getPropertyValue(name).trim()).filter(v => !/^(currentcolor|transparent)$/i.test(v) && CSS.supports('color', v)).map(hex));
    /** Whether the element itself sets this color, directly or through a variable. */
    const inline = (property, color) => own.has(color) || new RegExp(`(^|;)\\s*${property}\\s*:`).test(style);
    const typed = el.matches(TYPED), words = parseFloat(s.fontSize) > 0 && (typed || el.matches(PRESSED) && el.tagName === 'INPUT' || ownWords(el));
    const fill = hex(s.backgroundColor), text = hex(s.color), layers = shadowsOf(s.boxShadow);
    // A focus ring is often drawn as an even shadow all around, together with another line color. That is not how it usually looks.
    // The same element out of focus shows whether a line drawn that way is always there.
    const twins = el.matches(':focus') && el.classList.length ? [...el.getRootNode().querySelectorAll(`.${[...el.classList].map(c => CSS.escape(c)).join('.')}`)].filter(e => e !== el && e.localName === el.localName).map(e => shadowsOf(getComputedStyle(e).boxShadow)) : [];
    const rings = el.matches(':focus') ? layers.filter(l => isRing(l) && !twins.some(t => t.includes(l))) : [], shadow = layers.filter(l => !rings.includes(l)).join(', ') || undefined;
    const sides = SIDES.filter(d => px(s[`border${d}Width`]) > 0 && !['none', 'hidden'].includes(s[`border${d}Style`]));
    const lines = [...new Set(sides.map(d => hex(s[`border${d}Color`])).filter(Boolean))];
    const ringed = rings.length > 0 && lines.some(l => l !== fill);
    const picture = s.backgroundImage !== 'none', boxed = Boolean(fill || lines.length || shadow || picture);
    const corner = c => {
      const v = s[`border${c}Radius`], n = parseFloat(v), limit = Math.min(r.width, r.height) / 2;
      return !n ? undefined : /%/.test(v) ? n >= 50 ? 'round' : v : n >= limit ? 'round' : /\s/.test(v) ? v : `${px(v)}px`;
    };
    const corners = boxed || el.tagName === 'IMG' ? [...new Set(CORNERS.map(corner).filter(Boolean))] : [];

    count('fill', fill, inline('background(-color)?', fill));
    if (!ringed) for (const l of lines) count('line', l, inline('border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?', l));
    for (const c of corners) count('corner', c);
    count('shadow', shadow);
    if (words) {
      count('text', text, inline('color', text));
      count('size', `${px(s.fontSize)}px`);
      count('weight', s.fontWeight);
      count('font', s.fontFamily.split(',')[0].replace(/["']/g, '').trim());
    }
    // Only sizes somebody chose: a share of the width, or an "auto" margin, turns into whatever room is left.
    const chosen = el.computedStyleMap();
    for (const p of ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'row-gap', 'column-gap', 'margin-top', 'margin-bottom']) {
      const v = chosen.get(p);
      if (v?.unit === 'px' && px(v.value) > 0 && !(root && p.startsWith('margin'))) count('space', `${px(v.value)}px`);
    }

    if (root || ringed) return;
    const cardlike = el.childElementCount && (corners.length || shadow || sides.length === 4) && boxed && r.width >= 80 && r.height >= 48;
    const link = boxed && el.matches('a[href]');
    const kind = typed ? 'field' : el.matches(PRESSED) || link && !(cardlike && !words && isStack(el)) ? 'button'
      : fill && words && !el.childElementCount && (each || r.height <= 36) ? 'label'
        : cardlike ? 'card' : undefined;
    if (!kind) return;
    const inside = kind === 'button' && el.tagName !== 'INPUT' ? wordsIn(el) : kind !== 'card' && words ? el : undefined, w = inside && getComputedStyle(inside);
    const look = Object.fromEntries(Object.entries({
      fill, line: lines[0], corner: corners[0], shadow, padding: [s.paddingTop, s.paddingRight].map(v => `${px(v)}px`).join(' '),
      ...(w ? { text: hex(w.color), size: `${px(w.fontSize)}px`, weight: w.fontWeight } : {}),
    }).filter(([, v]) => v !== undefined));
    const id = each ? idOf(el) : undefined, code = `${el.tagName.toLowerCase()}${[...el.classList].map(c => `.${c}`).join('')}`.slice(0, 200);
    const key = JSON.stringify([kind, look, code, id]), seen = components.get(key) ?? { ...each ? { id } : {}, kind, look, n: 0, code };
    seen.n++;
    components.set(key, seen);
  };
  const visit = el => {
    // Words and boxes drawn inside a picture or an embedded page are not the app's own components.
    if (['SCRIPT', 'STYLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'OPTGROUP', 'IFRAME'].includes(el.tagName) || el instanceof SVGElement) return;
    read(el);
    for (const child of [...(el.shadowRoot?.children ?? []), ...childrenOf.call(el)]) visit(child);
  };
  visit(document.documentElement);
  return { values: [...values.values()], components: [...components.values()] };
};
