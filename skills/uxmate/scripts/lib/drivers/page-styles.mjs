/**
 * Reads how the current screen looks: its colors, text, corners, spacing and components, each with how often it shows.
 * It runs inside the page and takes no words from it.
 */
export const PAGE_STYLES = () => {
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
  const shadowOf = all => all === 'none' ? undefined : all.split(/,\s*(?![^(]*\))/)
    .filter(layer => hex(layer.replace(/\s+-?[\d.]+px.*$/, '')) && (layer.match(/-?[\d.]+px/g) ?? []).some(n => parseFloat(n))).join(', ') || undefined;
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

  const read = el => {
    const root = el === document.documentElement || el === document.body;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    const right = Math.max(innerWidth, document.documentElement.scrollWidth);
    if (!root && (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom + scrollY <= 0 || r.left >= right || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return;
    const style = el.getAttribute('style') ?? '';
    const own = new Set([...style.matchAll(/--[\w-]+(?=\s*:)/g)].map(([name]) => s.getPropertyValue(name).trim()).filter(v => !/^(currentcolor|transparent)$/i.test(v) && CSS.supports('color', v)).map(hex));
    /** Whether the element itself sets this color, directly or through a variable. */
    const inline = (property, color) => own.has(color) || new RegExp(`(^|;)\\s*${property}\\s*:`).test(style);
    const typed = el.matches(TYPED), words = parseFloat(s.fontSize) > 0 && (typed || el.matches(PRESSED) && el.tagName === 'INPUT' || [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
    const fill = hex(s.backgroundColor), text = hex(s.color), shadow = shadowOf(s.boxShadow);
    const sides = SIDES.filter(d => px(s[`border${d}Width`]) > 0 && !['none', 'hidden'].includes(s[`border${d}Style`]));
    const lines = [...new Set(sides.map(d => hex(s[`border${d}Color`])).filter(Boolean))];
    const picture = s.backgroundImage !== 'none', boxed = Boolean(fill || lines.length || shadow || picture);
    const corner = c => {
      const v = s[`border${c}Radius`], n = parseFloat(v), limit = Math.min(r.width, r.height) / 2;
      return !n ? undefined : /%/.test(v) ? n >= 50 ? 'round' : v : n >= limit ? 'round' : /\s/.test(v) ? v : `${px(v)}px`;
    };
    const corners = boxed || el.tagName === 'IMG' ? [...new Set(CORNERS.map(corner).filter(Boolean))] : [];

    count('fill', fill, inline('background(-color)?', fill));
    for (const l of lines) count('line', l, inline('border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?', l));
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

    if (root) return;
    const kind = typed ? 'field' : el.matches(PRESSED) || boxed && el.matches('a[href]') ? 'button'
      : fill && words && !el.childElementCount && r.height <= 36 ? 'label'
        : el.childElementCount && (corners.length || shadow || sides.length === 4) && boxed && r.width >= 80 && r.height >= 48 ? 'card' : undefined;
    if (!kind) return;
    const look = Object.fromEntries(Object.entries({
      fill, line: lines[0], corner: corners[0], shadow, padding: [s.paddingTop, s.paddingRight].map(v => `${px(v)}px`).join(' '),
      ...(kind === 'card' || !words ? {} : { text, size: `${px(s.fontSize)}px`, weight: s.fontWeight }),
    }).filter(([, v]) => v !== undefined));
    const key = JSON.stringify([kind, look]), seen = components.get(key) ?? { kind, look, n: 0, code: `${el.tagName.toLowerCase()}${[...el.classList].map(c => `.${c}`).join('')}`.slice(0, 200) };
    seen.n++;
    components.set(key, seen);
  };
  // A form with a field named "children" would answer with that field instead.
  const childrenOf = Object.getOwnPropertyDescriptor(Element.prototype, 'children').get;
  const visit = el => {
    // Words and boxes drawn inside a picture or an embedded page are not the app's own components.
    if (['SCRIPT', 'STYLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'OPTGROUP', 'IFRAME'].includes(el.tagName) || el instanceof SVGElement) return;
    read(el);
    for (const child of [...(el.shadowRoot?.children ?? []), ...childrenOf.call(el)]) visit(child);
  };
  visit(document.documentElement);
  return { values: [...values.values()], components: [...components.values()] };
};
